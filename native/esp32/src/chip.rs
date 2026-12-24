//! Runs the chip in step with a circuit. esp32sim's own loop counts time in rounds, so a pin that moves in the
//! middle of one is seen at its start. This one gives every device access its own exact time: a core runs ahead
//! on plain memory only, and in front of a device register it waits until the rest of the chip has got there.

use emu_core::Core;
use esp_soc::{CoreState, Soc, SocBus as _};

use crate::pads::Pads;

/// How far one busy core gets ahead of the other, in clocks. They only see each other's memory.
const APART: u64 = 1024;
/// The longest stretch at once while a device that can't say when it next does something is on (WiFi).
const BLIND: u64 = 4800;
/// The longest stretch at once otherwise.
const FAR: u64 = 200_000;

/// Why a run ended.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Why { Time = 0, Pin = 1, Stuck = 2 }

/// What follows the call for the time in MicroPython's `mp_hal_delay_us`, where a sleep too short for the scheduler is
/// spent: so long since it began (a4, a7)? If that's 150 us short of a5 yet, see to what's pending and ask again.
const DELAY: [u8; 18] = [0x40, 0xbb, 0xc0, 0x77, 0xba, 0x01, 0x0b, 0xbb, 0x70, 0xaa, 0xc0, 0x0c, 0x0c, 0x6a, 0x9a, 0xb7, 0x9c, 0x1c];
const PENDING: u64 = 150;
/// Counts of the 64-bit timer in a microsecond.
const COUNTS: u64 = 2;

pub struct Chip {
    pub m: esp32::Machine,
    pub pads: Pads,
    /// How many clocks each core is ahead of the devices.
    ahead: [u64; 2],
    /// The core is in front of a device access.
    at_device: [bool; 2],
    held: bool,
    /// Clocks an instruction takes, on average.
    cpi: u32,
    pub resets: u32,
    /// Where the program asks for the time, and a place that gets it which has been looked at: whether it's that loop.
    asks_at: u32,
    caller: (u32, bool),
}

impl Chip {
    pub fn new(flash: usize, cpi: u32) -> Self {
        let mut m = esp32::machine([0x24, 0x6f, 0x28, 0x5a, 0x11, 0x22], flash);
        m.bus.set_flash_size(flash);
        m.bus.use_wires();
        m.bus.lazy = true;
        m.rt.enabled = false;
        for core in &mut m.cores { core.set_jit(true); core.set_approximate_cpi(cpi); }
        Chip { m, pads: Pads::default(), ahead: [0; 2], at_device: [false; 2], held: true, cpi, resets: 0, asks_at: 0, caller: (0, false) }
    }

    pub fn boot(&mut self) {
        self.m.boot_rom();
        for core in &mut self.m.cores { core.set_approximate_cpi(self.cpi); }
    }

    /// Lets `clocks` go by for the devices and for every core that isn't ahead already.
    fn pass(&mut self, clocks: u64) {
        for (i, core) in self.m.cores.iter_mut().enumerate() {
            let own = self.ahead[i].min(clocks);
            self.ahead[i] -= own;
            if clocks > own { core.idle_advance((clocks - own) as u32); }
        }
        emu_core::Bus::tick(&mut self.m.bus, clocks as u32);
    }

    /// How many microseconds core `i`, about to ask for the time, goes on asking for it with nothing else to do.
    fn delays(&mut self, i: usize) -> u64 {
        let core = &self.m.cores[i];
        if core.pc != self.asks_at || core.irq_pending() { return 0; }
        // It's two calls down from the loop, whose registers are still in the window's file.
        let frame = |up: u32, n: u32| core.ar[((core.windowbase * 4).wrapping_sub(up * 8).wrapping_add(n) & 63) as usize];
        if [2, 4].iter().any(|n| core.windowstart >> (core.windowbase.wrapping_sub(*n) & 15) & 1 == 0) { return 0; }
        let back = frame(1, 0) & 0x3fff_ffff | 0x4000_0000;
        if back != self.caller.0 {
            let code: Vec<u8> = (0..DELAY.len() as u32).filter_map(|n| emu_core::Bus::fetch(&mut self.m.bus, back + n).ok().map(|b| b[0])).collect();
            self.caller = (back, code == DELAY);
        }
        if !self.caller.1 { return 0; }
        let began = u64::from(frame(2, 4)) << 32 | u64::from(frame(2, 7));
        let Some(gone) = self.m.bus.time().and_then(|t| (t / COUNTS).checked_sub(began)) else { return 0 };
        // A little less than that: the loop itself finds when it's time.
        u64::from(frame(2, 5)).saturating_sub(gone + PENDING + 2)
    }

    fn interrupts(&mut self) {
        if !self.m.bus.irq_dirty { return; }
        self.m.bus.irq_dirty = false;
        if self.m.bus.refresh_irq() {
            let mut lines = [0u32; 2];
            esp32::Esp32::irqs(&self.m.bus, &mut lines);
            for (core, line) in self.m.cores.iter_mut().zip(lines) { core.set_irq(line); }
        }
        esp32::Esp32::peripheral_event(&self.m.bus, &mut self.m.cores);
    }

    /// Runs until the devices' clock reads `until`, or a pad the circuit answers has moved.
    pub fn run(&mut self, until: u64) -> Why {
        let why = self.go(until);
        self.m.bus.settle();
        why
    }
    fn go(&mut self, until: u64) -> Why {
        loop {
            if self.m.bus.sw_reset() {
                self.m.reboot();
                self.ahead = [0; 2]; self.at_device = [false; 2]; self.held = true;
                self.resets += 1;
                self.m.bus.pads_moved = true;
            }
            self.interrupts();
            let now = self.m.bus.now();
            if (self.m.bus.pads_moved || self.pads.due(now)) && self.pads.look(&mut self.m.bus, now) { return Why::Pin; }
            if now >= until { return Why::Time; }

            let second = match esp32::Esp32::core_state(&self.m.bus, 1) {
                CoreState::Reset => { self.held = true; false }
                CoreState::Held => false,
                CoreState::Running => {
                    if self.held {
                        self.held = false;
                        let (cores, bus) = (&mut self.m.cores, &mut self.m.bus);
                        esp32::Esp32::reset_core_with_bus(&mut cores[1], bus, 1);
                        self.ahead[1] = 0; self.at_device[1] = false;
                    }
                    true
                }
            };
            let on = [true, second];
            let cores = &self.m.cores;
            let busy: [bool; 2] = std::array::from_fn(|i| on[i] && (!cores[i].waiting() || cores[i].irq_pending()));

            // The next moment anything outside the cores happens.
            let bus = &mut self.m.bus;
            let far = match bus.idle_skip_limit() { 0 => BLIND, n => n.min(FAR) };
            let mut room = bus.quiet(far).min(bus.cpu_cycles_for_bus(until - now));
            if let Some(at) = self.pads.next() { room = room.min(bus.cpu_cycles_for_bus(at.saturating_sub(now))); }
            for i in 0..2 {
                if on[i] && !busy[i] { if let Some(n) = cores[i].cycles_until_wake() { room = room.min(self.ahead[i] + n); } }
            }
            let room = room.max(1);

            // The core that is furthest behind goes next; time goes by up to where it is.
            let i = match busy {
                [false, false] => { self.pass(room); continue; }
                [true, false] => 0,
                [false, true] => 1,
                [true, true] => usize::from(self.ahead[1] < self.ahead[0]),
            };
            if self.ahead[i] > 0 { self.pass(self.ahead[i].min(room)); continue; }
            esp32::Esp32::select_core(&mut self.m.bus, i);
            if self.at_device[i] {
                let idle = match self.delays(i) {
                    0 => 0,
                    us => self.m.bus.cpu_cycles_for_bus(us * 240).min(if busy[1 - i] { APART } else { room }).min(self.m.cores[i].cycles_until_timer().unwrap_or(u64::MAX)),
                };
                if idle > 200 {
                    self.m.cores[i].idle_advance(idle as u32);
                    self.ahead[i] = idle;
                    self.pass(idle.min(room));
                }
                if self.ahead[i] > 0 { continue; }
                self.at_device[i] = false;
                let before = self.m.cores[i].ccount;
                let asks = self.m.cores[i].pc;
                let step = self.m.cores[i].step(&mut self.m.bus);
                if std::mem::take(&mut self.m.bus.asked_time) { self.asks_at = asks; }
                self.ahead[i] = u64::from(self.m.cores[i].ccount.wrapping_sub(before)).min(64).max(1);
                if let Some(emu_core::Trap::Unimplemented(..)) = step.trap() { return Why::Stuck; }
                continue;
            }
            let other = 1 - i;
            let room = if busy[other] { room.min(self.ahead[other] + APART) } else { room };
            let budget = (room / u64::from(self.cpi)).clamp(1, 0xffff) as u32;
            self.m.bus.set_defer(true);
            // It comes back after every few blocks. Nothing outside it has changed until it asks a device for
            // something, or time has to go by for the rest of the chip.
            let (core, bus) = (&mut self.m.cores[i], &mut self.m.bus);
            let (mut used, mut stuck) = (0, false);
            loop {
                let (n, trap) = core.run(bus, budget - used);
                used += n;
                stuck |= matches!(trap, Some(emu_core::Trap::Unimplemented(..)));
                if used >= budget || n == 0 || stuck || emu_core::Bus::deferred(bus) || bus.irq_dirty || core.waiting() { break; }
            }
            self.at_device[i] = self.m.bus.take_deferred();
            self.m.bus.set_defer(false);
            self.ahead[i] = u64::from(used) * u64::from(self.cpi);
            if stuck { return Why::Stuck; }
        }
    }
}
