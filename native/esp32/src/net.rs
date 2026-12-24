//! The network behind the made-up access point. Outside is the page: it opens connections to the board, and the
//! board's own ones outward find nobody there.

use std::cell::RefCell;
use std::collections::{BTreeMap, VecDeque};
use std::io::{self, ErrorKind};
use std::net::SocketAddrV4;
use std::rc::Rc;

use esp_soc::nat::{Connect, FlowId, NatTransport, Resolve};

/// Bytes that wait each way before the sender has to.
const WAITING: usize = 256 * 1024;

#[derive(Default)]
pub struct Line {
    pub to_board: VecDeque<u8>,
    pub from_board: Vec<u8>,
    /// The page has said all it will.
    pub page_done: bool,
    /// The board has said all it will.
    pub board_done: bool,
    /// The board's side is gone: 1 closed, 2 cut off (nobody listens there, or it gave up).
    pub gone: u32,
}

#[derive(Default)]
pub struct Lines { pub open: BTreeMap<FlowId, Line>, asked: VecDeque<(FlowId, u16)>, last: FlowId, lookups: VecDeque<(u32, Resolve)>, last_lookup: u32 }
impl Lines {
    pub fn dial(&mut self, port: u16) -> FlowId {
        self.last += 1;
        self.open.insert(self.last, Line::default());
        self.asked.push_back((self.last, port));
        self.last
    }
}

pub struct Page(pub Rc<RefCell<Lines>>);
fn wait<T>() -> io::Result<T> { Err(ErrorKind::WouldBlock.into()) }
impl NatTransport for Page {
    fn tcp_connect(&mut self, _to: SocketAddrV4) -> Option<FlowId> { let mut l = self.0.borrow_mut(); l.last += 1; Some(l.last) }
    fn tcp_state(&mut self, id: FlowId) -> Connect {
        if self.0.borrow().open.contains_key(&id) { Connect::Open } else { Connect::Failed(ErrorKind::ConnectionRefused) }
    }
    fn tcp_read(&mut self, id: FlowId, buf: &mut [u8]) -> io::Result<usize> {
        let mut lines = self.0.borrow_mut();
        let Some(line) = lines.open.get_mut(&id) else { return Ok(0) };
        if line.to_board.is_empty() { return if line.page_done { Ok(0) } else { wait() }; }
        let n = buf.len().min(line.to_board.len());
        for (to, from) in buf.iter_mut().zip(line.to_board.drain(..n)) { *to = from; }
        Ok(n)
    }
    fn tcp_write(&mut self, id: FlowId, data: &[u8]) -> io::Result<usize> {
        let mut lines = self.0.borrow_mut();
        let Some(line) = lines.open.get_mut(&id) else { return Err(ErrorKind::ConnectionReset.into()) };
        let n = data.len().min(WAITING - line.from_board.len().min(WAITING));
        if n == 0 { return wait(); }
        line.from_board.extend_from_slice(&data[..n]);
        Ok(n)
    }
    fn tcp_shutdown(&mut self, id: FlowId) { if let Some(line) = self.0.borrow_mut().open.get_mut(&id) { line.board_done = true; } }
    fn tcp_close(&mut self, id: FlowId, abort: bool) { if let Some(line) = self.0.borrow_mut().open.get_mut(&id) { line.gone = if abort { 2 } else { 1 }; } }
    fn udp_open(&mut self, _to: SocketAddrV4) -> io::Result<FlowId> { let mut l = self.0.borrow_mut(); l.last += 1; Ok(l.last) }
    fn udp_send(&mut self, _id: FlowId, data: &[u8]) -> io::Result<usize> { Ok(data.len()) }
    fn udp_recv(&mut self, _id: FlowId, _buf: &mut [u8]) -> io::Result<usize> { wait() }
    fn udp_close(&mut self, _id: FlowId) {}
    fn resolver(&self) -> [u8; 4] { [10, 0, 2, 3] }
    /// Only time servers are known here (the network itself tells the time). For any other name it says so at once, and
    /// a program sees that instead of waiting.
    fn resolve(&mut self, name: &str, kind: u16) -> Option<u32> {
        let mut l = self.0.borrow_mut();
        l.last_lookup += 1;
        let clock = name.split('.').any(|part| part == "ntp" || part == "time");
        let found = if !clock { Resolve::Failed(3) } else { Resolve::Addrs(if kind == 1 { vec![[10, 0, 2, 2]] } else { Vec::new() }, 3600) };
        let id = l.last_lookup;
        l.lookups.push_back((id, found));
        Some(id)
    }
    fn resolved(&mut self) -> Option<(u32, Resolve)> { self.0.borrow_mut().lookups.pop_front() }
    fn tcp_accept(&mut self) -> Option<(FlowId, [u8; 4], u16)> { self.0.borrow_mut().asked.pop_front().map(|(id, port)| (id, [10, 0, 2, 15], port)) }
}
