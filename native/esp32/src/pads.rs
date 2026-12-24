//! What the chip does to the pads the circuit is wired to, noted as it happens: levels, pulls, the two DACs. PWM
//! is one frequency and one duty inside the emulator; here it becomes the edges a wire has.

use esp32::bus::SocBus;
use esp32::wires::{Act, Call};
use esp_soc::SocBus as _;

/// Kinds of note, as Bredbord's boards have them.
const LEVELS: u32 = 0;
const BYTE: u32 = 1;
const PULLS: u32 = 2;
const VOLTS: u32 = 4;
const I2C: u32 = 5;
/// Words in a note: the clock (low, high), one that's free, what's driven, where, the kind, and two more.
pub const NOTE: usize = 8;

/// A bus a part reads whole, by the bits of its pads (31 for no select): it's handed bytes instead of edges. A bit on each
/// rising clock, the count starting again while the select is high.
#[derive(Clone, Copy, Default)]
struct Tap { serial: bool, clock: usize, data: usize, select: usize, word: u32, n: u32 }

struct Pwm { bit: usize, hz: f64, duty: u32, start: f64 }
impl Pwm {
    fn period(&self) -> f64 { esp32::periph::CPU_HZ as f64 / self.hz }
    fn high(&self) -> f64 { self.period() * f64::from(self.duty) / 65536.0 }
    /// Whether it's high at `now`, and when that next changes.
    fn at(&self, now: u64) -> (bool, u64) {
        let (period, high) = (self.period(), self.high());
        let turns = ((now as f64 - self.start) / period).floor().max(0.0);
        let from = self.start + turns * period;
        // An edge is on the first whole clock it's due by.
        let (fall, rise) = ((from + high).ceil() as u64, (from + period).ceil() as u64);
        if now >= rise { (true, (from + period + high).ceil() as u64) } else if now >= fall { (false, rise) } else { (true, fall) }
    }
}

/// The pads that come out on the board's header. Masks here have a bit for each, in the header's order.
#[derive(Default)]
pub struct Pads {
    /// The GPIO of each bit.
    pins: Vec<u8>,
    /// The ones the circuit is on, and those of them it may answer: a change there ends the run.
    seen: u32,
    stop: u32,
    /// SCL and SDA of each I2C bus the parts on it are handed whole.
    pub i2c: Vec<(usize, usize)>,
    taps: [Tap; 4],
    tapped: u32,
    pub out: u32,
    pub drives: u32,
    pub up: u32,
    pub down: u32,
    dac: [Option<u32>; 2],
    pwm: Vec<Pwm>,
    next: u64,
    /// The levels the circuit holds pads at, and the ones it holds.
    levels: u32,
    held: u32,
    pub notes: Vec<u32>,
}

impl Pads {
    pub fn header(&mut self, pins: &[u8]) { self.pins = pins.to_vec(); }
    /// The bus at place `i`, or none there. Before `watch`.
    pub fn tap(&mut self, i: usize, serial: bool, clock: usize, data: usize, select: usize) {
        let Some(tap) = self.taps.get_mut(i) else { return };
        *tap = Tap { serial, clock: clock & 31, data: data & 31, select: select & 31, word: 0, n: 0 };
        self.tapped = self.taps.iter().filter(|t| t.serial).fold(0, |m, t| m | 1 << t.clock | 1 << t.data | if t.select < 31 { 1 << t.select } else { 0 });
    }
    /// The wiring is new: how the pads are now is what the circuit starts from, and only changes are noted.
    pub fn watch(&mut self, seen: u32, stop: u32, bus: &mut SocBus) {
        (self.seen, self.stop, self.dac) = (seen, stop, [None; 2]);
        if let Some(wires) = &mut bus.periph.wires { wires.seen = bits(seen).fold(0, |m, bit| m | 1 << self.pins[bit]); wires.whole = self.i2c.iter().map(|&(scl, sda)| (self.pins[scl], self.pins[sda])).collect(); }
        bus.pads_moved = true;
        let noted = self.notes.len();
        self.look(bus, bus.cycles());
        self.notes.truncate(noted);
        self.dac = [None; 2];
        bus.pads_moved = true;
    }
    /// When a PWM edge is next due on a pad that's watched.
    pub fn next(&self) -> Option<u64> { (!self.pwm.is_empty()).then_some(self.next) }
    pub fn due(&self, now: u64) -> bool { !self.pwm.is_empty() && now >= self.next }

    fn note(&mut self, now: u64, kind: u32, a: u32, b: u32) {
        self.notes.extend_from_slice(&[now as u32, (now >> 32) as u32, 0, self.out, self.drives, kind, a, b]);
    }

    /// Looks at the pads again. True if one the circuit may answer has moved.
    pub fn look(&mut self, bus: &mut SocBus, now: u64) -> bool {
        if bus.pads_moved {
            bus.pads_moved = false;
            let old = std::mem::take(&mut self.pwm);
            for bit in bits(self.seen) {
                let Some((hz, duty)) = bus.periph.pwm_output(u32::from(self.pins[bit])) else { continue };
                if hz <= 0.0 || duty == 0 || duty >= 65535 { continue; }
                // A new duty keeps the beat; a new frequency starts over.
                let start = old.iter().find(|p| p.bit == bit && p.hz == hz).map_or(now as f64, |p| p.start);
                self.pwm.push(Pwm { bit, hz, duty, start });
            }
        }
        self.words(bus, now);
        let (mut out, mut drives, mut up, mut down) = (0u32, 0u32, 0u32, 0u32);
        let gpio = &bus.periph.gpio;
        for bit in bits(self.seen | self.tapped) {
            let pin = usize::from(self.pins[bit]);
            if let Some(level) = gpio.driven(pin) { drives |= 1 << bit; out |= u32::from(level) << bit; }
            let (u, d) = gpio.pulls(pin);
            up |= u32::from(u) << bit; down |= u32::from(d) << bit;
        }
        self.next = u64::MAX;
        for p in &self.pwm {
            let (high, next) = p.at(now);
            out = out & !(1 << p.bit) | u32::from(high) << p.bit;
            self.next = self.next.min(next);
        }
        let pulled = ((up ^ self.up) | (down ^ self.down)) & self.seen;
        let moved = ((out ^ self.out) | (drives ^ self.drives)) & self.seen | pulled;
        let was = self.high();
        (self.out, self.drives, self.up, self.down) = (out, drives, up, down);
        if pulled != 0 { self.note(now, PULLS, up, down); } else if moved != 0 { self.note(now, LEVELS, 0, 0); }
        if self.tapped != 0 { self.follow(was, now); }
        for (i, pin) in [25u8, 26].into_iter().enumerate() {
            let Some(bit) = self.pins.iter().position(|p| *p == pin).filter(|bit| self.seen & (1 << bit) != 0) else { continue };
            let mv = bus.periph.adc.dac_outputs().iter().find(|(p, _)| *p == pin).map(|(_, mv)| *mv);
            if mv == self.dac[i] { continue; }
            self.dac[i] = mv;
            self.note(now, VOLTS, bit as u32, mv.unwrap_or(u32::MAX));
        }
        self.calls(bus, now) || moved & self.stop != 0
    }

    /// The levels on the pads: what the chip drives, or the circuit, or nothing, which is high here.
    fn high(&self) -> u32 { (self.out & self.drives) | (!self.drives & (self.levels | !self.held)) }

    /// Takes the bits off the buses handed over, as the parts on them would.
    fn follow(&mut self, was: u32, now: u64) {
        let is = self.high();
        for i in 0..self.taps.len() {
            let tap = &mut self.taps[i];
            if !tap.serial { continue; }
            if tap.select < 31 && is >> tap.select & 1 != 0 { (tap.word, tap.n) = (0, 0); continue; }
            if is >> tap.clock & 1 == 0 || was >> tap.clock & 1 != 0 { continue; }
            // Data that changes with the clock comes too late for this edge.
            tap.word = tap.word << 1 | (was >> tap.data & 1);
            tap.n += 1;
            if tap.n < 8 { continue; }
            let byte = tap.word & 0xff;
            (tap.word, tap.n) = (0, 0);
            self.note(now, BYTE, i as u32 | 8 << 8, byte);
        }
    }
    /// What an I2C port has done on a bus of parts that answer whole: true if it waits for them.
    fn calls(&mut self, bus: &mut SocBus, now: u64) -> bool {
        let Some(wires) = bus.periph.wires.as_mut().filter(|w| !w.calls.is_empty()) else { return false };
        for Call { scl, sda, act } in std::mem::take(&mut wires.calls) {
            let bit = |pin| self.pins.iter().position(|p| *p == pin).unwrap_or(31) as u32;
            let (what, value) = match act { Act::Start => (0, 0), Act::Write(b) => (1, b.into()), Act::Read { ack } => (2, ack.into()), Act::Stop => (3, 0) };
            self.note(now, I2C, what | bit(scl) << 8 | bit(sda) << 16, value);
        }
        true
    }
    /// Bytes an SPI port has sent with nobody at the edges go to the part that's handed them.
    fn words(&mut self, bus: &mut SocBus, now: u64) {
        let Some(wires) = bus.periph.wires.as_mut().filter(|w| !w.words.is_empty()) else { return };
        let words = std::mem::take(&mut wires.words);
        let high = self.high();
        // Which taps each port's clock and data are on.
        let taps = |port: usize| {
            let (clock, data) = if port == 2 { (8, 10) } else { (63, 65) };
            let [clock, data] = [clock, data].map(|signal| bus.periph.gpio.output_pins(signal));
            let on = |bit: usize, pads: u64| self.pins.get(bit).is_some_and(|pin| pads >> pin & 1 != 0);
            (0..self.taps.len()).filter(|&i| {
                let tap = self.taps[i];
                tap.serial && on(tap.clock, clock) && on(tap.data, data) && (tap.select == 31 || high >> tap.select & 1 == 0)
            }).fold(0u32, |mask, i| mask | 1 << i)
        };
        let ports = [2, 3].map(|port| if words.iter().any(|w| w.0 == port) { taps(port) } else { 0 });
        for (port, byte) in words {
            for i in bits(ports[port - 2]) { self.note(now, BYTE, i as u32 | 8 << 8, byte.into()); }
        }
    }

    /// Pads the program has made inputs of its own accord, that nothing on the chip holds: a pin left in the air.
    pub fn loose(&self, bus: &SocBus) -> u32 {
        let gpio = &bus.periph.gpio;
        self.pins.iter().enumerate().filter(|(_, pin)| {
            let pin = usize::from(**pin);
            gpio.chosen_input(pin) && gpio.driven(pin).is_none() && gpio.pulls(pin) == (false, false)
        }).fold(0, |mask, (bit, _)| mask | 1 << bit)
    }

    /// Pads the circuit holds at a level, and the levels; it lets go of the rest.
    pub fn set_inputs(&mut self, bus: &mut SocBus, levels: u32, holds: u32) {
        for bit in bits(holds) {
            if self.held & (1 << bit) == 0 || (levels ^ self.levels) & (1 << bit) != 0 { bus.gpio_set_input(self.pins[bit], levels & (1 << bit) != 0); }
        }
        for bit in bits(self.held & !holds) { bus.gpio_release_input(self.pins[bit]); }
        (self.held, self.levels) = (holds, levels);
        bus.wire_hear();
    }
}

pub fn bits(mut mask: u32) -> impl Iterator<Item = usize> {
    std::iter::from_fn(move || {
        if mask == 0 { return None; }
        let bit = mask.trailing_zeros() as usize;
        mask &= mask - 1;
        Some(bit)
    })
}
