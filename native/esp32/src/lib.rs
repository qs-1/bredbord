//! An ESP32 for a page to run in step with a circuit: esp32sim's chip behind a few plain functions. One chip an
//! instance. Masks of pads have a bit for each pad on the board's header, in the order `es_header` gives.
//!
//! `es_new`, `es_header`, `es_rom`, `es_flash`, `es_wifi` if it's to have a network, `es_boot`; then `es_watch` when the wiring
//! changes and, over and over, `es_inputs`, `es_run` and the notes it left.

use std::cell::RefCell;
use std::rc::Rc;

use esp_periph::AnalogSource;
use esp_soc::nat::Nat;
use esp_soc::SocBus as _;

mod chip;
mod net;
mod pads;
use chip::Chip;

#[link(wasm_import_module = "env")]
extern "C" { fn host_log(ptr: *const u8, len: usize); }
fn log(text: &str) {
    // SAFETY: the text is readable for its length, and the page copies it.
    unsafe { host_log(text.as_ptr(), text.len()) }
}

struct Desk { chip: Chip, lines: Rc<RefCell<net::Lines>>, said: Vec<u8>, taken: Vec<u8> }
static mut DESK: Option<Desk> = None;
/// The one chip of this instance. The page calls in from one thread, and nothing here calls back into it but
/// `host_log` and the compiler, neither of which calls in again.
#[allow(static_mut_refs)]
fn desk() -> &'static mut Desk {
    // SAFETY: one thread, one borrow at a time, as above.
    unsafe { DESK.as_mut() }.expect("es_new first")
}
/// # Safety
/// `ptr` is readable for `len` bytes.
unsafe fn bytes<'a>(ptr: *const u8, len: usize) -> &'a [u8] {
    if len == 0 { &[] } else { std::slice::from_raw_parts(ptr, len) }
}

#[no_mangle] pub extern "C" fn es_alloc(len: usize) -> *mut u8 { Box::into_raw(vec![0u8; len.max(1)].into_boxed_slice()) as *mut u8 }
/// # Safety
/// `ptr` came from `es_alloc(len)` and isn't used again.
#[no_mangle] pub unsafe extern "C" fn es_free(ptr: *mut u8, len: usize) { drop(Box::from_raw(std::ptr::slice_from_raw_parts_mut(ptr, len.max(1)))) }

/// A chip with `flash_mb` of empty flash, whose instructions take `cpi` clocks on average.
#[no_mangle] pub extern "C" fn es_new(flash_mb: u32, cpi: u32) {
    std::panic::set_hook(Box::new(|info| log(&format!("panic: {info}"))));
    let desk = Desk { chip: Chip::new((flash_mb as usize) << 20, cpi), lines: Default::default(), said: Vec::new(), taken: Vec::new() };
    // SAFETY: as for `desk`.
    unsafe { DESK = Some(desk) }
}
/// # Safety
/// `ptr` is readable for `len` bytes, here and in the next ones.
#[no_mangle] pub unsafe extern "C" fn es_rom(ptr: *const u8, len: usize) -> u32 {
    match desk().chip.m.load_input(esp_soc::LoadKind::Rom, bytes(ptr, len)) { Ok(()) => 1, Err(why) => { log(&why); 0 } }
}
/// # Safety
/// As `es_rom`.
#[no_mangle] pub unsafe extern "C" fn es_flash(at: u32, ptr: *const u8, len: usize) -> u32 {
    match desk().chip.m.write_flash(at as usize, bytes(ptr, len)) { Ok(()) => 1, Err(why) => { log(&why); 0 } }
}
/// Where the flash itself is, to read back what a program keeps there.
#[no_mangle] pub extern "C" fn es_flash_ptr() -> *const u8 { desk().chip.m.bus.flash.as_ptr() }
/// An access point in reach, `ssid=...,psk=...`, with the page as everything behind it.
/// # Safety
/// As `es_rom`.
#[no_mangle] pub unsafe extern "C" fn es_wifi(ptr: *const u8, len: usize) -> u32 {
    let d = desk();
    let Ok(cfg) = std::str::from_utf8(bytes(ptr, len)).map_err(|e| e.to_string()).and_then(esp_soc::wifi::ApConfig::parse) else { return 0 };
    let nat = || Nat::with_transport(false, Box::new(net::Page(d.lines.clone())));
    let done = d.chip.m.bus.attach_wifi(cfg, None).and_then(|()| d.chip.m.bus.attach_nat(Some(nat()), true));
    match done { Ok(()) => 1, Err(why) => { log(&why); 0 } }
}
#[no_mangle] pub extern "C" fn es_boot() { desk().chip.boot() }
/// The EN pin has been low: everything starts over as at power-on, but the flash.
#[no_mangle] pub extern "C" fn es_reset() { desk().chip.m.bus.request_reset(1) }
/// What GPIO 0, 2, 4, 5, 12 and 15 were at power-on, as the strapping register has it.
#[no_mangle] pub extern "C" fn es_strap(bits: u32) { desk().chip.m.bus.set_strap(bits) }

/// Runs `cycles` of the 240 MHz clock its time is counted in. 0 when they're over, 1 when a pad the circuit may
/// answer moved first, 2 when the program did something the emulator can't.
#[no_mangle] pub extern "C" fn es_run(cycles: f64, unix_ms: f64) -> u32 {
    esp_soc::host::set_unix_time_ms(unix_ms as u64);
    let chip = &mut desk().chip;
    chip.run(chip.m.bus.cycles() + cycles.max(0.0) as u64) as u32
}
#[no_mangle] pub extern "C" fn es_cycles() -> f64 { desk().chip.m.bus.cycles() as f64 }
#[no_mangle] pub extern "C" fn es_resets() -> u32 { desk().chip.resets }
#[no_mangle] pub extern "C" fn es_instructions(core: usize) -> f64 { desk().chip.m.cores[core].insn_count as f64 }

/// The GPIO of each bit of the masks: the pads on the board's header.
/// # Safety
/// As `es_rom`.
#[no_mangle] pub unsafe extern "C" fn es_header(ptr: *const u8, len: usize) { desk().chip.pads.header(bytes(ptr, len.min(32))) }
/// The pads the circuit is on, and those of them it may answer.
#[no_mangle] pub extern "C" fn es_watch(seen: u32, stop: u32) {
    let chip = &mut desk().chip;
    chip.pads.watch(seen, stop, &mut chip.m.bus);
}
/// A bus a part on it reads whole, one of four, by the bits of its pads: `mode` 1 for a serial one, 0 for none there. Before
/// `es_watch`. Its bytes are notes of kind 1.
#[no_mangle] pub extern "C" fn es_tap(i: usize, mode: u32, clock: usize, data: usize, select: usize) { desk().chip.pads.tap(i, mode == 1, clock, data, select); }
/// The I2C buses with nothing on them but parts that are handed them whole, `n` times SCL and SDA by the bits of their pads.
/// Before `es_watch`. What a port does there is a note of kind 5, and the run ends for `es_heard`.
#[no_mangle] pub unsafe extern "C" fn es_whole(ptr: *const u8, n: usize) { desk().chip.pads.i2c = bytes(ptr, n * 2).chunks(2).map(|b| (usize::from(b[0] & 31), usize::from(b[1] & 31))).collect(); }
/// What the parts make of the last such note: 1 for a byte one of them ACKs, 256 if none does, or the byte they give.
#[no_mangle] pub extern "C" fn es_heard(value: u32) { if let Some(wires) = &mut desk().chip.m.bus.periph.wires { wires.heard = value; } }
/// The levels the circuit puts on pads, and on which it puts one.
#[no_mangle] pub extern "C" fn es_inputs(levels: u32, holds: u32) {
    let chip = &mut desk().chip;
    chip.pads.set_inputs(&mut chip.m.bus, levels, holds);
}
/// How the watched pads are: 0 the levels driven, 1 where, 2 pulled up, 3 pulled down.
#[no_mangle] pub extern "C" fn es_pads(what: u32) -> u32 {
    let pads = &desk().chip.pads;
    [pads.out, pads.drives, pads.up, pads.down][what as usize & 3]
}
/// Pads the program reads that nothing on the chip holds.
#[no_mangle] pub extern "C" fn es_loose() -> u32 { let chip = &desk().chip; chip.pads.loose(&chip.m.bus) }
/// How much of the time a pad is high as the chip drives it, 0 to 1.
#[no_mangle] pub extern "C" fn es_lit(pin: u32) -> f32 {
    let periph = &desk().chip.m.bus.periph;
    match periph.pwm_output(pin) {
        Some((hz, duty)) if hz > 0.0 => duty as f32 / 65535.0,
        _ => f32::from(u8::from(periph.gpio.driven(pin as usize) == Some(true))),
    }
}
#[no_mangle] pub extern "C" fn es_notes() -> usize { desk().chip.pads.notes.len() / pads::NOTE }
#[no_mangle] pub extern "C" fn es_notes_ptr() -> *const u32 { desk().chip.pads.notes.as_ptr() }
#[no_mangle] pub extern "C" fn es_notes_clear() { desk().chip.pads.notes.clear() }
/// The volts on an analog pad, on their way to `heading` with this time constant (0: there already).
#[no_mangle] pub extern "C" fn es_analog(pin: u8, volts: f32, heading: f32, tau_us: f64) {
    let bus = &mut desk().chip.m.bus;
    let source = if tau_us > 0.0 { AnalogSource::Settling { from: volts, to: heading, tau_cycles: tau_us * 240.0, start_cycles: bus.cycles() } } else { AnalogSource::Const(volts) };
    bus.analog_set(pin, source);
}
#[no_mangle] pub extern "C" fn es_touch(pin: u8, touched: u32) { desk().chip.m.bus.set_touch_input(pin, touched != 0) }

/// Takes what the chip has sent out of its first serial port, the one behind the USB socket.
#[no_mangle] pub extern "C" fn es_said() -> usize {
    let d = desk();
    let [_, first, _, _] = d.chip.m.bus.console_take();
    d.said = first;
    d.said.len()
}
#[no_mangle] pub extern "C" fn es_said_ptr() -> *const u8 { desk().said.as_ptr() }
/// Types to it, as much as fits; gives how much that was.
/// # Safety
/// As `es_rom`.
#[no_mangle] pub unsafe extern "C" fn es_type(ptr: *const u8, len: usize) -> usize {
    let bus = &mut desk().chip.m.bus;
    let n = len.min(bus.uart_input_room(0));
    bus.uart_input(0, bytes(ptr, n));
    n
}

/// Whether the board has joined the network and been given its address, 10.0.2.15.
#[no_mangle] pub extern "C" fn es_joined() -> u32 { desk().chip.m.bus.periph.wifi.link.joined().into() }
/// Opens a connection to a port of the board; it's made once the board is on the network.
#[no_mangle] pub extern "C" fn es_dial(port: u32) -> u32 { desk().lines.borrow_mut().dial(port as u16) }
/// # Safety
/// As `es_rom`.
#[no_mangle] pub unsafe extern "C" fn es_send(id: u32, ptr: *const u8, len: usize) {
    if let Some(line) = desk().lines.borrow_mut().open.get_mut(&id) { line.to_board.extend(bytes(ptr, len)); }
}
/// Nothing more will be sent on it.
#[no_mangle] pub extern "C" fn es_sent(id: u32) { if let Some(line) = desk().lines.borrow_mut().open.get_mut(&id) { line.page_done = true; } }
/// Takes what the board has answered.
#[no_mangle] pub extern "C" fn es_answer(id: u32) -> usize {
    let d = desk();
    d.taken = d.lines.borrow_mut().open.get_mut(&id).map(|line| std::mem::take(&mut line.from_board)).unwrap_or_default();
    d.taken.len()
}
#[no_mangle] pub extern "C" fn es_answer_ptr() -> *const u8 { desk().taken.as_ptr() }
/// 0 while it's open, 1 when the board has said all it will, 2 when it's closed, 3 when it was cut off.
#[no_mangle] pub extern "C" fn es_line(id: u32) -> u32 {
    desk().lines.borrow().open.get(&id).map_or(3, |line| match line.gone { 0 => u32::from(line.board_done), n => n + 1 })
}
/// Hangs up and forgets it.
#[no_mangle] pub extern "C" fn es_hang_up(id: u32) { desk().lines.borrow_mut().open.remove(&id); }
