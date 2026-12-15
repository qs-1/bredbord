// RP2040 emulator core for bredbord, compiled to WebAssembly.
//
// Functional, not cycle-exact: every instruction costs one cycle, cores run in
// slices, peripherals are modelled at the register level and DMA transfers
// finish the moment they start. The boot ROM is replaced by small stubs that
// trap into C (memcpy, memset, bit ops, flash writes, the core 1 launch
// handshake). An ST7735 controller listens on an SPI port and an I2S amplifier
// on a PIO state machine, so a firmware that drives them gets a picture and
// sound without any pin-level timing. What a PIO program does isn't run: its
// FIFOs only empty at the pace its clock divider sets.

#include <stdint.h>

typedef uint8_t u8;
typedef uint16_t u16;
typedef uint32_t u32;
typedef uint64_t u64;
typedef int8_t i8;
typedef int16_t i16;
typedef int32_t i32;
typedef int64_t i64;

#define EXPORT(name) __attribute__((export_name(#name)))
#define INLINE static inline __attribute__((always_inline))
#define NOINLINE __attribute__((noinline))

void *memset(void *d, int c, unsigned long n) {
  u8 *p = d;
  while (n--) *p++ = (u8)c;
  return d;
}
void *memcpy(void *d, const void *s, unsigned long n) {
  u8 *p = d;
  const u8 *q = s;
  while (n--) *p++ = *q++;
  return d;
}
void *memmove(void *d, const void *s, unsigned long n) {
  u8 *p = d;
  const u8 *q = s;
  if (p < q) {
    while (n--) *p++ = *q++;
  } else {
    p += n;
    q += n;
    while (n--) *--p = *--q;
  }
  return d;
}

// ---------------------------------------------------------------- memory

#define FLASH_SIZE (2u * 1024 * 1024)
#define SRAM_SIZE 0x42000u
#define ROM_SIZE 0x4000u
#define XIPRAM_SIZE 0x4000u
#define USBRAM_SIZE 0x1000u

static u8 flash[FLASH_SIZE];
static u8 sram[SRAM_SIZE];
static u8 rom[ROM_SIZE];
static u8 xipram[XIPRAM_SIZE];
static u8 usbram[USBRAM_SIZE];

INLINE u32 ld32(const u8 *p) { return *(const u32 *)p; }
INLINE u16 ld16(const u8 *p) { return *(const u16 *)p; }
INLINE void st32(u8 *p, u32 v) { *(u32 *)p = v; }
INLINE void st16(u8 *p, u16 v) { *(u16 *)p = v; }

// ---------------------------------------------------------------- decoded instructions

typedef struct {
  u8 op, a, b, c;
  u32 imm;
} Dec;

static Dec dflash[FLASH_SIZE / 2];
static Dec dsram[SRAM_SIZE / 2];
static Dec drom[ROM_SIZE / 2];
static Dec dxip[XIPRAM_SIZE / 2];

enum {
  OP_NONE = 0,  // not decoded yet
  OP_LSL_I, OP_LSR_I, OP_ASR_I, OP_ADD_R, OP_SUB_R, OP_ADD_I3, OP_SUB_I3,
  OP_MOV_I, OP_CMP_I, OP_ADD_I8, OP_SUB_I8,
  OP_AND, OP_EOR, OP_LSL_R, OP_LSR_R, OP_ASR_R, OP_ADC, OP_SBC, OP_ROR,
  OP_TST, OP_RSB, OP_CMP_R, OP_CMN, OP_ORR, OP_MUL, OP_BIC, OP_MVN,
  OP_ADD_HI, OP_CMP_HI, OP_MOV_HI, OP_BX, OP_BLX,
  OP_LDR_LIT,
  OP_STR_R, OP_STRH_R, OP_STRB_R, OP_LDRSB_R, OP_LDR_R, OP_LDRH_R, OP_LDRB_R, OP_LDRSH_R,
  OP_STR_I, OP_LDR_I, OP_STRB_I, OP_LDRB_I, OP_STRH_I, OP_LDRH_I,
  OP_STR_SP, OP_LDR_SP, OP_ADR, OP_ADD_SPI, OP_ADDSP, OP_SUBSP,
  OP_SXTH, OP_SXTB, OP_UXTH, OP_UXTB, OP_PUSH, OP_POP, OP_CPSIE, OP_CPSID,
  OP_REV, OP_REV16, OP_REVSH, OP_BKPT, OP_NOP, OP_WFE, OP_WFI, OP_SEV,
  OP_STM, OP_LDM, OP_BCOND, OP_SVC, OP_UDF, OP_B, OP_BL, OP_MSR, OP_MRS, OP_BARRIER,
  OP_MOVS_R, // LSL #0 alias: MOVS rd, rm
  OP_JIT,    // compiled block: imm = function table index, a = address top byte it was compiled for
};

// ---------------------------------------------------------------- cores

enum { RUN = 0, SLEEP_WFI, SLEEP_WFE, IN_BOOTROM, HALTED };

typedef struct {
  u32 accum[2], base[3], ctrl[2];
} Interp;

typedef struct {
  u32 r[16];
  u32 pc;
  u32 nz;  // N = bit 31, Z = (nz == 0)
  u32 cf, vf;
  u32 msp, psp, primask, control, ipsr, vtor;
  u64 cycles, limit;
  u64 instructions;
  int state, event, check, id;
  // NVIC / SCB
  u32 nvic_enable, nvic_pending, ipr[8], shpr2, shpr3, scr;
  int pendsv, pendst;
  u64 active;  // bit per exception number
  u32 active_irq;
  // SysTick
  u32 syst_csr, syst_rvr, syst_cvr;
  // SIO per core
  u32 div_dividend, div_divisor, div_quot, div_rem, div_csr;
  Interp interp[2];
  // core 1 boot handshake
  int boot_seq;
  u32 boot_vals[3];
  u32 halt_reason;
} Core;

static Core cores[2];

// ---------------------------------------------------------------- global state

static u64 now;  // cycles of the slowest core at the last slice boundary
static u32 clk_sys_hz = 12000000;
static u32 hz_override;
static u64 time_base_cycles, time_base_us;

static u32 apb[0x70000 / 4];     // backing store for plain APB registers
static u32 ahb_misc[0x10000 / 4];  // USB regs, PIO, misc

static u32 resets_reset = 0x01ffffff;
static u32 psm_frce_off;

// unmapped access diagnostics
static u32 bad_count, bad_addr, bad_pc;

static u32 gpio_out, gpio_oe, gpio_in_ext;
// While set, a core that changes what the pins drive stops there, so the circuit can answer first.
static u32 pin_watch, pin_stopped;
static u64 pin_stop_at;

// XIP streaming: STREAM_ADDR/STREAM_CTR fill a FIFO read at XIP_CTRL+0x1c or XIP_AUX
static u32 xip_stream_addr, xip_stream_ctr;
static u32 xip_stream_pop(void) {
  if (!xip_stream_ctr) return 0;
  u32 off = (xip_stream_addr & ~3u) & 0xffffff;
  u32 v = off + 4 <= FLASH_SIZE ? ld32(flash + off) : 0xffffffffu;
  xip_stream_addr += 4;
  xip_stream_ctr--;
  return v;
}

// short trace of recent PCs for debugging
static u32 trace_pc[64], trace_r[64][4];
static u32 trace_pos, trace_on;
static u32 watch_pc = 1, watch_n, watch_r[64][8];
static u32 prof_on, prof_n, prof_pc[65536];

// FIFOs: fifo[c] carries words from core c to the other core
static u32 fifo[2][8];
static u32 fifo_head[2], fifo_count[2];
static u32 fifo_err[2];  // per reading core: bit2 WOF, bit3 ROE
static u32 spinlocks;

// timer
static u32 timer_alarm[4], timer_armed, timer_intr, timer_inte, timer_intf;
static u32 timer_latched_hi;

// UART
#define UART_TX_CAP 65536
#define UART_RX_CAP 256
typedef struct {
  u32 regs[0x50 / 4];
  u8 tx[UART_TX_CAP];
  u32 tx_len;
  u8 rx[UART_RX_CAP];
  u32 rx_head, rx_count;
} Uart;
static Uart uart[2];

// SPI
typedef struct {
  u32 cr0, cr1, cpsr, imsc, dmacr, rx_count;
} Spi;
static Spi spi[2];

// DMA
typedef struct {
  u32 read, write, count, reload, ctrl;
} DmaCh;
static DmaCh dma[12];
static u32 dma_intr, dma_inte0, dma_intf0, dma_inte1, dma_intf1;
static u32 dma_timer[4];

// ST7735
#define LCD_W 128
#define LCD_H 160
static u16 lcd_fb[LCD_W * LCD_H];
static int lcd_sck = -1, lcd_sda = -1, lcd_dc = -1, lcd_cs = -1, lcd_rst = -1;
static u32 lcd_cmd, lcd_argn, lcd_args[4];
static u32 lcd_xs, lcd_xe, lcd_ys, lcd_ye, lcd_x, lcd_y, lcd_madctl, lcd_hi, lcd_half;
static u32 lcd_writes, lcd_frames, lcd_inverted, lcd_on;

// PIO: the registers, and for each state machine when its TX FIFO runs dry
typedef struct {
  u32 regs[0x148 / 4];
  u64 dry_ns[4];
} Pio;
static Pio pio[2];

// I2S amplifier: the frames it was sent (right in the top half), and their rate
#define I2S_CAP 32768u
static u32 i2s_buf[I2S_CAP];
static u32 i2s_count, i2s_hz;
static int i2s_din = -1, i2s_bclk = -1, i2s_lrc = -1;

// ---------------------------------------------------------------- time

INLINE u32 hz_eff(void) { return hz_override ? hz_override : clk_sys_hz; }

static u64 cycles_to_us(u64 cyc) {
  return time_base_us + (cyc - time_base_cycles) * 1000000ull / hz_eff();
}
static void rebase_time(u64 at) {
  time_base_us = cycles_to_us(at);
  time_base_cycles = at;
}
static u64 us_to_cycles(u64 us) {
  if (us <= time_base_us) return time_base_cycles;
  return time_base_cycles + ((us - time_base_us) * hz_eff() + 999999) / 1000000ull;
}

static Core *cur;  // core doing the current bus access (NULL for DMA)
INLINE u64 access_cycles(void) { return cur ? cur->cycles : now; }

// ---------------------------------------------------------------- forward

static u32 periph_read(u32 a);
static void periph_write(u32 a, u32 v);
static void update_irqs(void);
static void dma_check(void);
static u64 dma_next_ns(void);
static void dma_trigger(int ch);
static void spi_out(int i, u32 v);
static void sio_write(Core *c, u32 a, u32 v);
static u32 sio_read(Core *c, u32 a);
static u32 ppb_read(Core *c, u32 a);
static void ppb_write(Core *c, u32 a, u32 v);

// ---------------------------------------------------------------- bus

// SRAM chunks (32 bytes) holding decoded or compiled code. A write to one
// drops the decode cache from 256 bytes before it (a compiled block that
// starts there can run into the chunk) up to its end.
#define CODE_SHIFT 5
#define CODE_BACK 8
static u8 code_page[(SRAM_SIZE >> CODE_SHIFT) + 1];
static u32 code_inval_count, code_inval_hist[(SRAM_SIZE >> 8) + 1];
static NOINLINE void inval_code_page(u32 off) {
  u32 pg = off >> CODE_SHIFT;
  code_inval_hist[off >> 8]++;
  u32 from = pg >= CODE_BACK ? pg - CODE_BACK : 0;
  for (u32 p = from; p <= pg; p++) code_page[p] = 0;
  memset(&dsram[from << (CODE_SHIFT - 1)], 0, ((pg - from + 1) << (CODE_SHIFT - 1)) * sizeof(Dec));
  code_inval_count++;
}
INLINE void inval_sram(u32 off) {
  if (code_page[off >> CODE_SHIFT]) inval_code_page(off);
}

static u32 first_bad_addr, first_bad_pc, first_bad_lr, first_bad_core;
static u64 first_bad_instr;
static void bad(u32 a) {
  if (!bad_count) trace_on = 0;
  if (!bad_count && cur) {
    first_bad_addr = a;
    first_bad_pc = cur->pc;
    first_bad_lr = cur->r[14];
    first_bad_core = (u32)cur->id;
    first_bad_instr = cur->cycles;
  }
  bad_count++;
  bad_addr = a;
  bad_pc = cur ? cur->pc : 0;
}

static NOINLINE u32 slow_read32(u32 a) {
  switch (a >> 28) {
    case 0x0:
      if (a < ROM_SIZE) return ld32(rom + a);
      break;
    case 0x1: {
      u32 hi = a >> 24;
      if (hi <= 0x13) {
        u32 off = a & 0xffffff;
        if (off < FLASH_SIZE) return ld32(flash + off);
        return 0;
      }
      if (hi == 0x15 && (a & 0xffffff) < XIPRAM_SIZE) return ld32(xipram + (a & 0xffffff));
      if (hi == 0x14) {
        switch (a & 0xff) {
          case 0x08: return 0x1 | (xip_stream_ctr ? 0 : 2);  // STAT: flush ready, fifo empty
          case 0x14: return xip_stream_addr;
          case 0x18: return xip_stream_ctr;
          case 0x1c: return xip_stream_pop();
        }
        return 0;
      }
      if (hi == 0x18) {
        if ((a & 0xff) == 0x28) return 0x6;  // SSI SR: TFNF | TFE
        return 0;
      }
      break;
    }
    case 0x2: {
      u32 off = a & 0x00ffffff;
      if (((a >> 24) & 0xf) <= 1 && off < SRAM_SIZE) return ld32(sram + off);
      break;
    }
    case 0x4:
    case 0x5:
      return periph_read(a);
    case 0xd:
      return sio_read(cur, a);
    case 0xe:
      return ppb_read(cur, a);
  }
  bad(a);
  return 0;
}

static NOINLINE void slow_write32(u32 a, u32 v) {
  switch (a >> 28) {
    case 0x1: {
      u32 hi = a >> 24;
      if (hi == 0x15 && (a & 0xffffff) < XIPRAM_SIZE) {
        u32 off = a & 0xffffff;
        st32(xipram + off, v);
        dxip[off >> 1].op = 0;
        dxip[(off >> 1) + 1].op = 0;
        if (off >> 1) dxip[(off >> 1) - 1].op = 0;
        return;
      }
      if (hi == 0x14) {
        if ((a & 0xff) == 0x14) xip_stream_addr = v;
        if ((a & 0xff) == 0x18) xip_stream_ctr = v & 0x3fffff;
        return;
      }
      if (hi == 0x18) return;  // SSI: ignored
      if (hi <= 0x13) return;                  // writes to XIP flash do nothing
      break;
    }
    case 0x2: {
      u32 off = a & 0x00ffffff;
      if (((a >> 24) & 0xf) <= 1 && off < SRAM_SIZE) {
        st32(sram + off, v);
        inval_sram(off);
        return;
      }
      break;
    }
    case 0x4:
    case 0x5:
      periph_write(a, v);
      return;
    case 0xd:
      sio_write(cur, a, v);
      return;
    case 0xe:
      ppb_write(cur, a, v);
      return;
  }
  bad(a);
}

INLINE int is_plain(u32 a) { return (a >> 28) == 2 || (a >> 28) == 1 || (a >> 28) == 0; }

static NOINLINE u32 slow_read16(u32 a) {
  if (is_plain(a)) {
    u32 w = slow_read32(a & ~3u);
    return (w >> ((a & 2) * 8)) & 0xffff;
  }
  return (slow_read32(a & ~3u) >> ((a & 2) * 8)) & 0xffff;
}
static NOINLINE u32 slow_read8(u32 a) { return (slow_read32(a & ~3u) >> ((a & 3) * 8)) & 0xff; }

static NOINLINE void slow_write16(u32 a, u32 v) {
  u32 t = a >> 28;
  if (t == 2) {
    u32 off = a & 0x00ffffff;
    if (((a >> 24) & 0xf) <= 1 && off < SRAM_SIZE) {
      st16(sram + off, (u16)v);
      inval_sram(off);
      return;
    }
  }
  if (t == 1 && (a >> 24) == 0x15 && (a & 0xffffff) < XIPRAM_SIZE) {
    u32 off = a & 0xffffff;
    st16(xipram + off, (u16)v);
    dxip[off >> 1].op = 0;
    if (off >> 1) dxip[(off >> 1) - 1].op = 0;
    return;
  }
  if (a >= 0x50100000u && a < 0x50101000u) {
    st16(usbram + (a & 0xffe), (u16)v);
    return;
  }
  if (t == 0xd || t == 0xe || t == 4 || t == 5) {
    // narrow writes to peripherals are replicated across the word
    v &= 0xffff;
    slow_write32(a & ~3u, v | (v << 16));
    return;
  }
  if (t == 1) return;
  bad(a);
}

static NOINLINE void slow_write8(u32 a, u32 v) {
  u32 t = a >> 28;
  if (t == 2) {
    u32 off = a & 0x00ffffff;
    if (((a >> 24) & 0xf) <= 1 && off < SRAM_SIZE) {
      sram[off] = (u8)v;
      inval_sram(off & ~1u);
      return;
    }
  }
  if (t == 1 && (a >> 24) == 0x15 && (a & 0xffffff) < XIPRAM_SIZE) {
    u32 off = a & 0xffffff;
    xipram[off] = (u8)v;
    dxip[off >> 1].op = 0;
    if (off >> 1) dxip[(off >> 1) - 1].op = 0;
    return;
  }
  if (a >= 0x50100000u && a < 0x50101000u) {
    usbram[a & 0xfff] = (u8)v;
    return;
  }
  if (t == 0xd || t == 0xe || t == 4 || t == 5) {
    v &= 0xff;
    slow_write32(a & ~3u, v * 0x01010101u);
    return;
  }
  if (t == 1) return;
  bad(a);
}

// Fast paths: SRAM (0x20xxxxxx) and flash (0x10xxxxxx) inline.
INLINE u32 rd32(u32 a) {
  u32 off = a - 0x20000000u;
  if (off < SRAM_SIZE) return ld32(sram + off);
  off = a - 0x10000000u;
  if (off < FLASH_SIZE) return ld32(flash + off);
  return slow_read32(a);
}
INLINE u32 rd16(u32 a) {
  u32 off = a - 0x20000000u;
  if (off < SRAM_SIZE) return ld16(sram + off);
  off = a - 0x10000000u;
  if (off < FLASH_SIZE) return ld16(flash + off);
  return slow_read16(a);
}
INLINE u32 rd8(u32 a) {
  u32 off = a - 0x20000000u;
  if (off < SRAM_SIZE) return sram[off];
  off = a - 0x10000000u;
  if (off < FLASH_SIZE) return flash[off];
  return slow_read8(a);
}
INLINE void wr32(u32 a, u32 v) {
  u32 off = a - 0x20000000u;
  if (off < SRAM_SIZE) {
    st32(sram + off, v);
    inval_sram(off);
    return;
  }
  slow_write32(a, v);
}
INLINE void wr16(u32 a, u32 v) {
  u32 off = a - 0x20000000u;
  if (off < SRAM_SIZE) {
    st16(sram + off, (u16)v);
    inval_sram(off);
    return;
  }
  slow_write16(a, v);
}
INLINE void wr8(u32 a, u32 v) {
  u32 off = a - 0x20000000u;
  if (off < SRAM_SIZE) {
    sram[off] = (u8)v;
    inval_sram(off & ~1u);
    return;
  }
  slow_write8(a, v);
}

// ---------------------------------------------------------------- clocks

static void recompute_clk_sys(void) {
  u32 clk_base = 0x40008000u;
  u32 ctrl = apb[(clk_base + 0x3c - 0x40000000u) >> 2];
  u32 div = apb[(clk_base + 0x40 - 0x40000000u) >> 2] >> 8;
  if (!div) div = 1;
  u32 hz = 12000000;
  if (ctrl & 1) {
    u32 aux = (ctrl >> 5) & 7;
    if (aux == 0) {
      u32 pb = (0x40028000u - 0x40000000u) >> 2;
      u32 cs = apb[pb], fb = apb[pb + 2], prim = apb[pb + 3];
      u32 refdiv = cs & 0x3f;
      u32 pd1 = (prim >> 16) & 7, pd2 = (prim >> 12) & 7;
      if (refdiv && fb && pd1 && pd2) hz = (u32)((u64)12000000 / refdiv * fb / (pd1 * pd2));
    }
  }
  hz /= div;
  if (hz != clk_sys_hz) {
    rebase_time(access_cycles());
    clk_sys_hz = hz;
  }
}

// ---------------------------------------------------------------- timer

// Microseconds added to the timer on top of the cycles run: the app moves the
// timer along with the wall clock when the cores can't keep up, so a game
// still runs at its real pace and only draws fewer frames.
static u64 timer_skew;
static u64 timer_now_us(void) { return cycles_to_us(access_cycles()) + timer_skew; }

static void timer_check(void) {
  dma_check();
  if (!timer_armed) return;
  u32 lo = (u32)(cycles_to_us(now) + timer_skew);
  for (int i = 0; i < 4; i++) {
    if ((timer_armed >> i) & 1) {
      if ((i32)(lo - timer_alarm[i]) >= 0) {
        timer_armed &= ~(1u << i);
        timer_intr |= 1u << i;
      }
    }
  }
}

static u64 timer_next_event(void) {
  u64 best = ~0ull;
  u64 nus = cycles_to_us(now);
  u64 due = dma_next_ns();
  if (due != ~0ull) {
    u64 at = due / 1000 + 1;
    best = at <= nus + timer_skew ? now : us_to_cycles(at - timer_skew);
  }
  if (!timer_armed) return best;
  u32 lo = (u32)(nus + timer_skew);
  for (int i = 0; i < 4; i++) {
    if ((timer_armed >> i) & 1) {
      i32 d = (i32)(timer_alarm[i] - lo);
      u64 t = d <= 0 ? now : us_to_cycles(nus + (u32)d);
      if (t < best) best = t;
    }
  }
  return best;
}

static u32 timer_read(u32 off) {
  u64 t = timer_now_us();
  switch (off) {
    case 0x08: return timer_latched_hi;
    case 0x0c: timer_latched_hi = (u32)(t >> 32); return (u32)t;
    case 0x10: case 0x14: case 0x18: case 0x1c: return timer_alarm[(off - 0x10) >> 2];
    case 0x20: return timer_armed;
    case 0x24: return (u32)(t >> 32);
    case 0x28: return (u32)t;
    case 0x34: return timer_intr;
    case 0x38: return timer_inte;
    case 0x3c: return timer_intf;
    case 0x40: return (timer_intr | timer_intf) & timer_inte;
  }
  return 0;
}

static u32 timer_pending_hi;
static void timer_write(u32 off, u32 v) {
  switch (off) {
    case 0x00: timer_pending_hi = v; break;
    case 0x04: {
      u64 t = ((u64)timer_pending_hi << 32) | v;
      u64 at = access_cycles();
      time_base_cycles = at;
      time_base_us = t;
      break;
    }
    case 0x10: case 0x14: case 0x18: case 0x1c: {
      int i = (off - 0x10) >> 2;
      timer_alarm[i] = v;
      timer_armed |= 1u << i;
      // fire at once if already due, as seen by the writing core
      if ((i32)((u32)timer_now_us() - v) >= 0) {
        timer_armed &= ~(1u << i);
        timer_intr |= 1u << i;
      }
      break;
    }
    case 0x20: timer_armed &= ~v; break;
    case 0x34: timer_intr &= ~v; break;
    case 0x38: timer_inte = v & 0xf; break;
    case 0x3c: timer_intf = v & 0xf; break;
  }
  update_irqs();
}

// ---------------------------------------------------------------- UART (PL011)

static u32 uart_read(int n, u32 off) {
  Uart *u = &uart[n];
  switch (off) {
    case 0x00: {
      if (!u->rx_count) return 0;
      u32 b = u->rx[u->rx_head];
      u->rx_head = (u->rx_head + 1) % UART_RX_CAP;
      u->rx_count--;
      update_irqs();
      return b;
    }
    case 0x18: {
      u32 fr = 0x80;  // TXFE
      if (!u->rx_count) fr |= 0x10;
      if (u->rx_count >= 32) fr |= 0x40;
      return fr;
    }
    case 0x3c: return u->rx_count ? 0x50 : 0;
    case 0x40: return (u->rx_count ? 0x50 : 0) & u->regs[0x38 / 4];
    case 0xfe0: return 0x11;
    case 0xfe4: return 0x10;
    case 0xfe8: return 0x34;
    case 0xfec: return 0x00;
  }
  if (off < 0x50) return u->regs[off >> 2];
  return 0;
}

static void uart_write(int n, u32 off, u32 v) {
  Uart *u = &uart[n];
  if (off == 0x00) {
    if (u->tx_len < UART_TX_CAP) u->tx[u->tx_len++] = (u8)v;
    return;
  }
  if (off < 0x50) u->regs[off >> 2] = v;
  update_irqs();
}

static u32 uart_irq(int n) {
  Uart *u = &uart[n];
  return (u->rx_count ? 0x50 : 0) & u->regs[0x38 / 4];
}

// What a GPIO is switched to (IO_BANK0's FUNCSEL): 1 SPI, 6 PIO0, 7 PIO1.
static u32 pin_func(int pin) { return apb[(0x14004 + 8 * (u32)pin) >> 2] & 0x1f; }

// ---------------------------------------------------------------- SPI (PL022) + ST7735

static void lcd_reset(void) {
  lcd_cmd = 0;
  lcd_argn = 0;
  lcd_madctl = 0;
  lcd_xs = 0;
  lcd_xe = LCD_W - 1;
  lcd_ys = 0;
  lcd_ye = LCD_H - 1;
  lcd_x = lcd_y = 0;
  lcd_half = 0;
  lcd_inverted = 0;
  lcd_on = 0;
}

static void lcd_pixel(u32 v) {
  u32 lx = lcd_x, ly = lcd_y;
  u32 mv = lcd_madctl & 0x20, mx = lcd_madctl & 0x40, my = lcd_madctl & 0x80;
  i32 px, py;
  if (mv) {
    px = mx ? (i32)(LCD_W - 1) - (i32)ly : (i32)ly;
    py = my ? (i32)(LCD_H - 1) - (i32)lx : (i32)lx;
  } else {
    px = mx ? (i32)(LCD_W - 1) - (i32)lx : (i32)lx;
    py = my ? (i32)(LCD_H - 1) - (i32)ly : (i32)ly;
  }
  if (px >= 0 && px < LCD_W && py >= 0 && py < LCD_H) {
    // the panel's sub-pixels are BGR: with MADCTL.BGR set, the controller swaps
    // so the first field of the data shows as red
    if (!(lcd_madctl & 0x08)) v = ((v & 0x1f) << 11) | (v & 0x07e0) | (v >> 11);
    lcd_fb[py * LCD_W + px] = (u16)v;
    lcd_writes++;
  }
  if (++lcd_x > lcd_xe) {
    lcd_x = lcd_xs;
    if (++lcd_y > lcd_ye) {
      lcd_y = lcd_ys;
      lcd_frames++;
    }
  }
}

static void lcd_byte(int dc, u32 b) {
  if (!dc) {
    lcd_cmd = b;
    lcd_argn = 0;
    lcd_half = 0;
    switch (b) {
      case 0x01: lcd_reset(); break;
      case 0x20: lcd_inverted = 0; break;
      case 0x21: lcd_inverted = 1; break;
      case 0x28: lcd_on = 0; break;
      case 0x29: lcd_on = 1; break;
      case 0x2c: lcd_x = lcd_xs; lcd_y = lcd_ys; break;
    }
    return;
  }
  switch (lcd_cmd) {
    case 0x2a:
    case 0x2b:
      if (lcd_argn < 4) lcd_args[lcd_argn] = b;
      if (++lcd_argn == 4) {
        u32 s = (lcd_args[0] << 8) | lcd_args[1], e = (lcd_args[2] << 8) | lcd_args[3];
        if (lcd_cmd == 0x2a) {
          lcd_xs = s;
          lcd_xe = e;
        } else {
          lcd_ys = s;
          lcd_ye = e;
        }
      }
      break;
    case 0x36:
      if (lcd_argn++ == 0) lcd_madctl = b;
      break;
    case 0x2c:
      if (!lcd_half) {
        lcd_hi = b;
        lcd_half = 1;
      } else {
        lcd_half = 0;
        lcd_pixel((lcd_hi << 8) | b);
      }
      break;
    default:
      lcd_argn++;
  }
}

static void spi_out(int i, u32 v) {
  Spi *s = &spi[i];
  if (s->rx_count < 8) s->rx_count++;
  // the panel only hears the port its clock and data pins are switched to
  if (lcd_sck < 0 || ((lcd_sck >> 3) & 1) != i || pin_func(lcd_sck) != 1 || pin_func(lcd_sda) != 1) return;
  if (lcd_cs >= 0 && ((gpio_out >> lcd_cs) & 1)) return;
  if (lcd_rst >= 0 && !((gpio_out >> lcd_rst) & 1) && ((gpio_oe >> lcd_rst) & 1)) return;
  int dc = lcd_dc >= 0 ? (int)((gpio_out >> lcd_dc) & 1) : 1;
  if ((s->cr0 & 0xf) == 15) {
    lcd_byte(dc, (v >> 8) & 0xff);
    lcd_byte(dc, v & 0xff);
  } else {
    lcd_byte(dc, v & 0xff);
  }
}

static u32 spi_read(int i, u32 off) {
  Spi *s = &spi[i];
  switch (off) {
    case 0x00: return s->cr0;
    case 0x04: return s->cr1;
    case 0x08:
      if (s->rx_count) s->rx_count--;
      return 0;
    case 0x0c: return 0x3 | (s->rx_count ? 4 : 0) | (s->rx_count >= 8 ? 8 : 0);
    case 0x10: return s->cpsr;
    case 0x14: return s->imsc;
    case 0x18: return 0x8 | (s->rx_count ? 4 : 0);
    case 0x1c: return (0x8 | (s->rx_count ? 4 : 0)) & s->imsc;
    case 0x24: return s->dmacr;
    case 0xfe0: return 0x22;
    case 0xfe4: return 0x10;
    case 0xfe8: return 0x34;
  }
  return 0;
}

static void spi_write(int i, u32 off, u32 v) {
  Spi *s = &spi[i];
  switch (off) {
    case 0x00: s->cr0 = v; break;
    case 0x04: s->cr1 = v; break;
    case 0x08: spi_out(i, v & 0xffff); break;
    case 0x10: s->cpsr = v; break;
    case 0x14: s->imsc = v; break;
    case 0x24: s->dmacr = v; break;
  }
}

// ---------------------------------------------------------------- PIO (its output FIFOs only)

#define PIO_CLKDIV(p, sm) (p)->regs[(0xc8 + (sm) * 0x18) / 4]
#define PIO_SHIFTCTRL(p, sm) (p)->regs[(0xd0 + (sm) * 0x18) / 4]
#define PIO_PINCTRL(p, sm) (p)->regs[(0xdc + (sm) * 0x18) / 4]

static u64 timer_now_ns(void) { return timer_now_us() * 1000; }

// How long a state machine takes over one FIFO word: two of its cycles a bit,
// as anything with a clock line (I2S, SPI) has.
static u64 pio_word_ns(Pio *p, int sm) {
  u32 bits = (PIO_SHIFTCTRL(p, sm) >> 25) & 31;
  if (!bits) bits = 32;
  u32 div = PIO_CLKDIV(p, sm) >> 8;  // 16.8 fixed point
  if (!div) div = 256;
  return (u64)bits * 2 * div * 15625 / 4 / (hz_eff() / 1000);
}

static void pio_put(int n, int sm, u32 v) {
  Pio *p = &pio[n];
  u64 t = timer_now_ns(), word = pio_word_ns(p, sm);
  // The timer moves on in steps when the cores can't keep up (timer_skew), so a
  // word a little late still follows straight on from the last.
  if (p->dry_ns[sm] + 100000000ull < t) p->dry_ns[sm] = t;
  p->dry_ns[sm] += word;
  if (i2s_din < 0) return;
  u32 pins = PIO_PINCTRL(p, sm);
  if ((int)(pins & 31) != i2s_din || (int)((pins >> 10) & 31) != i2s_bclk || i2s_lrc != i2s_bclk + 1) return;
  u32 func = 6 + (u32)n;
  if (pin_func(i2s_din) != func || pin_func(i2s_bclk) != func || pin_func(i2s_lrc) != func) return;
  i2s_buf[i2s_count++ % I2S_CAP] = v;
  i2s_hz = (u32)(1000000000ull / (word ? word : 1));
}

static u32 pio_read(int n, u32 off) {
  Pio *p = &pio[n];
  if (off == 0x004) {  // FSTAT
    u32 v = 0x00000f00;  // nothing ever arrives
    u64 t = timer_now_ns();
    for (int sm = 0; sm < 4; sm++) {
      u32 depth = (PIO_SHIFTCTRL(p, sm) >> 30) & 1 ? 8 : 4;
      if (p->dry_ns[sm] <= t) v |= 1u << (24 + sm);
      else if (p->dry_ns[sm] - t > depth * pio_word_ns(p, sm)) v |= 1u << (16 + sm);
    }
    return v;
  }
  if (off == 0x008 || off == 0x00c || (off >= 0x020 && off < 0x030)) return 0;  // FDEBUG, FLEVEL, RXF
  return off < 0x148 ? p->regs[off >> 2] : 0;
}

static void pio_write(int n, u32 off, u32 v) {
  if (off >= 0x010 && off < 0x020) pio_put(n, (int)((off - 0x010) >> 2), v);
  else if (off == 0x000) pio[n].regs[0] = v & 0xf;  // the restart bits clear themselves
  else if (off < 0x148) pio[n].regs[off >> 2] = v;
}

// ---------------------------------------------------------------- DMA

static const u8 dma_reg_kind[16] = {0, 1, 2, 3, 3, 0, 1, 2, 3, 2, 0, 1, 3, 1, 2, 0};

static u32 dma_bus_read(u32 a, u32 size) {
  Core *saved = cur;
  cur = 0;
  u32 v = size == 4 ? rd32(a) : size == 2 ? rd16(a) : rd8(a);
  cur = saved;
  return v;
}
static void dma_bus_write(u32 a, u32 v, u32 size) {
  Core *saved = cur;
  cur = 0;
  if (size == 4) wr32(a, v);
  else if (size == 2) wr16(a, v);
  else wr8(a, v);
  cur = saved;
}

static int dma_depth;

// Moves up to `most` of a channel's transfers.
static void dma_move(DmaCh *d, u32 most) {
  u32 ctrl = d->ctrl;
  u32 size = 1u << ((ctrl >> 2) & 3);
  int inc_r = (ctrl >> 4) & 1, inc_w = (ctrl >> 5) & 1;
  u32 ring = (ctrl >> 6) & 0xf;
  int ring_w = (ctrl >> 10) & 1;
  int bswap = (ctrl >> 22) & 1;
  u32 ring_mask = ring ? (1u << ring) - 1 : 0;
  u32 r = d->read, w = d->write;
  u32 n = d->count < most ? d->count : most;
  d->count -= n;
  for (; n; n--) {
    u32 v = dma_bus_read(r, size);
    if (bswap) {
      if (size == 4) v = __builtin_bswap32(v);
      else if (size == 2) v = (u16)((v >> 8) | (v << 8));
    }
    dma_bus_write(w, v, size);
    if (inc_r) {
      u32 nr = r + size;
      if (ring && !ring_w) nr = (r & ~ring_mask) | (nr & ring_mask);
      r = nr;
    }
    if (inc_w) {
      u32 nw = w + size;
      if (ring && ring_w) nw = (w & ~ring_mask) | (nw & ring_mask);
      w = nw;
    }
  }
  d->read = r;
  d->write = w;
}

static void dma_done(int ch) {
  DmaCh *d = &dma[ch];
  u32 ctrl = d->ctrl;
  d->ctrl &= ~(1u << 24);
  if (!((ctrl >> 21) & 1)) dma_intr |= 1u << ch;
  u32 chain = (ctrl >> 11) & 0xf;
  if (chain != (u32)ch && chain < 12 && dma_depth < 32) {
    dma_depth++;
    dma_trigger((int)chain);
    dma_depth--;
  }
}

// A channel feeding a PIO state machine's FIFO goes at the state machine's pace,
// a batch of words at a time; every other one finishes the moment it starts.
#define DMA_BATCH 64
static u32 dma_paced;  // the channels with a batch on its way out
static u64 *dma_dry(DmaCh *d) {
  u32 treq = (d->ctrl >> 15) & 0x3f;
  return treq < 16 && (treq & 4) == 0 ? &pio[treq >> 3].dry_ns[treq & 3] : 0;
}

static void dma_check(void) {
  if (!dma_paced) return;
  for (int ch = 0; ch < 12; ch++) {
    for (int i = 0; i < 64 && ((dma_paced >> ch) & 1); i++) {
      DmaCh *d = &dma[ch];
      if (*dma_dry(d) > (cycles_to_us(now) + timer_skew) * 1000) break;
      if (d->count) {
        dma_move(d, DMA_BATCH);
        continue;
      }
      dma_paced &= ~(1u << ch);
      dma_done(ch);
      update_irqs();
    }
  }
}

static u64 dma_next_ns(void) {
  u64 best = ~0ull;
  for (u32 m = dma_paced; m; m &= m - 1) {
    u64 t = *dma_dry(&dma[__builtin_ctz(m)]);
    if (t < best) best = t;
  }
  return best;
}

static void dma_run(int ch) {
  DmaCh *d = &dma[ch];
  if (dma_dry(d)) {
    dma_move(d, DMA_BATCH);
    dma_paced |= 1u << ch;
    return;
  }
  dma_move(d, ~0u);
  dma_done(ch);
}

static void dma_trigger(int ch) {
  DmaCh *d = &dma[ch];
  if (!(d->ctrl & 1)) return;
  d->count = d->reload;
  d->ctrl |= 1u << 24;
  dma_run(ch);
  update_irqs();
}

static u32 dma_read(u32 off) {
  if (off < 0x300) {
    int ch = off >> 6;
    if (ch >= 12) return 0;
    DmaCh *d = &dma[ch];
    switch (dma_reg_kind[(off & 0x3f) >> 2]) {
      case 0: return d->read;
      case 1: return d->write;
      case 2: return d->count;
      default: return d->ctrl;
    }
  }
  switch (off) {
    case 0x400: return dma_intr;
    case 0x404: return dma_inte0;
    case 0x408: return dma_intf0;
    case 0x40c: return (dma_intr | dma_intf0) & dma_inte0;
    case 0x414: return dma_inte1;
    case 0x418: return dma_intf1;
    case 0x41c: return (dma_intr | dma_intf1) & dma_inte1;
    case 0x420: case 0x424: case 0x428: case 0x42c: return dma_timer[(off - 0x420) >> 2];
    case 0x448: return 12;  // N_CHANNELS
  }
  if (off >= 0x804 && off < 0x804 + 12 * 0x40) {  // DBG_TCR
    int ch = (off - 0x804) >> 6;
    if (((off - 0x804) & 0x3f) == 0) return dma[ch].reload;
  }
  return 0;
}

static void dma_write(u32 off, u32 v) {
  if (off < 0x300) {
    int ch = off >> 6;
    if (ch >= 12) return;
    DmaCh *d = &dma[ch];
    u32 r = (off & 0x3f) >> 2;
    switch (dma_reg_kind[r]) {
      case 0: d->read = v; break;
      case 1: d->write = v; break;
      case 2: d->reload = v; break;
      default:
        d->ctrl = (d->ctrl & (1u << 24)) | (v & ~((1u << 24) | 0xe0000000u));
        break;
    }
    if ((r & 3) == 3 && (r == 3 || v != 0)) dma_trigger(ch);
    return;
  }
  switch (off) {
    case 0x400: dma_intr &= ~v; break;
    case 0x404: dma_inte0 = v; break;
    case 0x408: dma_intf0 = v; break;
    case 0x40c: dma_intr &= ~v; break;
    case 0x414: dma_inte1 = v; break;
    case 0x418: dma_intf1 = v; break;
    case 0x41c: dma_intr &= ~v; break;
    case 0x420: case 0x424: case 0x428: case 0x42c: dma_timer[(off - 0x420) >> 2] = v; break;
    case 0x430:
      for (int i = 0; i < 12; i++)
        if ((v >> i) & 1) dma_trigger(i);
      break;
    case 0x444:  // CHAN_ABORT
      for (int i = 0; i < 12; i++)
        if ((v >> i) & 1) {
          dma[i].ctrl &= ~(1u << 24);
          dma_paced &= ~(1u << i);
        }
      break;
  }
  update_irqs();
}

// ---------------------------------------------------------------- APB / AHB peripherals

static void core1_power(int off);

static u32 periph_read_raw(u32 a) {
  if (a >= 0x50000000u) {
    if (a < 0x50001000u) return dma_read(a - 0x50000000u);
    if (a >= 0x50100000u && a < 0x50101000u) return ld32(usbram + (a - 0x50100000u));
    if ((a & 0xfff00000u) == 0x50400000u) return xip_stream_pop();  // XIP_AUX
    if ((a & 0xfff00000u) == 0x50200000u || (a & 0xfff00000u) == 0x50300000u)
      return pio_read((a >> 20) & 1, a & 0xfff);
    return ahb_misc[(a & 0xffff) >> 2];
  }
  u32 off = a - 0x40000000u;
  if (off >= 0x70000) return 0;
  u32 blk = off & ~0x3fffu, r = off & 0xfff;
  switch (blk) {
    case 0x00000:
      if (r == 0) return 0x20002927;  // CHIP_ID: RP2040 B2
      if (r == 4) return 2;           // PLATFORM: ASIC
      return 0;
    case 0x08000:  // clocks
      // CLK_x_SELECTED: one-hot source for the glitchless ref/sys muxes, 1 for the rest
      if (r == 0x38) return 1u << (apb[(0x08030) >> 2] & 3);
      if (r == 0x44) return 1u << (apb[(0x0803c) >> 2] & 1);
      if (r <= 0x78 && (r % 12) == 8) return 1;
      break;
    case 0x0c000:  // resets
      if (r == 0x8) return ~resets_reset & 0x01ffffff;
      if (r == 0x0) return resets_reset;
      break;
    case 0x10000:  // PSM
      if (r == 0x4) return psm_frce_off;
      if (r == 0xc) return 0x1ffff;
      break;
    case 0x24000:  // XOSC
      if (r == 0x04) return 0x80001000u;
      break;
    case 0x28000:
    case 0x2c000:  // PLL
      if (r == 0x0) return apb[off >> 2] | 0x80000000u;
      break;
    case 0x34000: return uart_read(0, r);
    case 0x38000: return uart_read(1, r);
    case 0x3c000: return spi_read(0, r);
    case 0x40000: return spi_read(1, r);
    case 0x54000: return timer_read(r);
    case 0x58000:  // watchdog
      if (r == 0x08) return 0;
      if (r == 0x2c) return apb[off >> 2] | ((apb[off >> 2] >> 9) & 1) << 10;
      break;
    case 0x60000:  // ROSC
      if (r == 0x18) return 0x80001000u;
      break;
    case 0x6c000:  // TBMAN
      if (r == 0) return 1;
      break;
  }
  return apb[(blk | r) >> 2];
}

static void periph_write_raw(u32 a, u32 v) {
  if (a >= 0x50000000u) {
    if (a < 0x50001000u) {
      dma_write(a - 0x50000000u, v);
      return;
    }
    if (a >= 0x50100000u && a < 0x50101000u) {
      st32(usbram + (a - 0x50100000u), v);
      return;
    }
    if ((a & 0xfff00000u) == 0x50200000u || (a & 0xfff00000u) == 0x50300000u) {
      pio_write((a >> 20) & 1, a & 0xfff, v);
      return;
    }
    ahb_misc[(a & 0xffff) >> 2] = v;
    return;
  }
  u32 off = a - 0x40000000u;
  if (off >= 0x70000) return;
  u32 blk = off & ~0x3fffu, r = off & 0xfff;
  switch (blk) {
    case 0x0c000:
      if (r == 0) resets_reset = v & 0x01ffffff;
      return;
    case 0x10000:
      if (r == 0x4) {
        u32 old = psm_frce_off;
        psm_frce_off = v & 0x1ffff;
        if ((old ^ psm_frce_off) & (1u << 16)) core1_power((psm_frce_off >> 16) & 1);
        return;
      }
      break;
    case 0x34000: uart_write(0, r, v); return;
    case 0x38000: uart_write(1, r, v); return;
    case 0x3c000: spi_write(0, r, v); return;
    case 0x40000: spi_write(1, r, v); return;
    case 0x54000: timer_write(r, v); return;
  }
  apb[(blk | r) >> 2] = v;
  if (blk == 0x08000 || blk == 0x28000) recompute_clk_sys();
}

static u32 periph_read(u32 a) {
  u32 alias = (a >> 12) & 3;
  if (alias && !(a >= 0x50100000u && a < 0x50101000u)) a &= ~0x3000u;
  return periph_read_raw(a);
}

static void periph_write(u32 a, u32 v) {
  u32 alias = (a >> 12) & 3;
  if (a >= 0x50100000u && a < 0x50101000u) alias = 0;
  if (!alias) {
    periph_write_raw(a, v);
    return;
  }
  a &= ~0x3000u;
  u32 off = a - 0x40000000u;
  // write-1-to-clear interrupt registers only care about the bits written
  if (a == 0x50000400u || a == 0x5000040cu || a == 0x5000041cu || ((off & ~0xfffu) == 0x54000 && (off & 0xfff) == 0x34)) {
    if (alias == 2 || alias == 1) periph_write_raw(a, v);
    return;
  }
  u32 cur_v = periph_read_raw(a);
  if (alias == 1) cur_v ^= v;
  else if (alias == 2) cur_v |= v;
  else cur_v &= ~v;
  periph_write_raw(a, cur_v);
}

// ---------------------------------------------------------------- SIO

static void fifo_push(int from, u32 v);

static u32 interp_lane(Interp *ip, int lane, u32 *full_part, int is_interp1) {
  (void)is_interp1;
  u32 ctrl = ip->ctrl[lane];
  u32 in = ((ctrl >> 16) & 1) ? ip->accum[lane ^ 1] : ip->accum[lane];
  u32 shift = ctrl & 31, lsb = (ctrl >> 5) & 31, msb = (ctrl >> 10) & 31;
  u32 shifted = in >> shift;
  u32 mask = (msb == 31 ? 0xffffffffu : ((1u << (msb + 1)) - 1)) & ~((1u << lsb) - 1);
  u32 v = shifted & mask;
  if (((ctrl >> 15) & 1) && msb < 31 && ((v >> msb) & 1)) v |= ~((1u << (msb + 1)) - 1);
  *full_part = v;
  return v;
}

static void interp_results(Interp *ip, int is_interp1, u32 res[3], u32 sm[2]) {
  u32 v0, v1;
  interp_lane(ip, 0, &v0, is_interp1);
  interp_lane(ip, 1, &v1, is_interp1);
  sm[0] = v0;
  sm[1] = v1;
  u32 c0 = ip->ctrl[0], c1 = ip->ctrl[1];
  u32 in0 = ((c0 >> 16) & 1) ? ip->accum[1] : ip->accum[0];
  u32 in1 = ((c1 >> 16) & 1) ? ip->accum[0] : ip->accum[1];
  int blend = !is_interp1 && ((c0 >> 21) & 1);
  int clamp = is_interp1 && ((c0 >> 22) & 1);
  u32 r0, r1, full;
  u32 f0 = ((c0 >> 19) & 3) << 28, f1 = ((c1 >> 19) & 3) << 28;
  if (blend) {
    u32 alpha = v1 & 0xff;
    i64 diff = ((c1 >> 15) & 1) ? (i64)(i32)ip->base[1] - (i64)(i32)ip->base[0] : (i64)ip->base[1] - (i64)ip->base[0];
    r1 = (u32)((i64)ip->base[0] + ((diff * (i64)alpha) >> 8)) | f1;
    r0 = alpha;
    full = ip->base[2] + v0;
  } else {
    r0 = ip->base[0] + (((c0 >> 18) & 1) ? in0 : v0);
    r1 = (ip->base[1] + (((c1 >> 18) & 1) ? in1 : v1)) | f1;
    full = ip->base[2] + v0 + v1;
    if (clamp) {
      if ((c0 >> 15) & 1)
        r0 = (i32)v0 < (i32)ip->base[0] ? ip->base[0] : (i32)v0 > (i32)ip->base[1] ? ip->base[1] : v0;
      else
        r0 = v0 < ip->base[0] ? ip->base[0] : v0 > ip->base[1] ? ip->base[1] : v0;
    }
    r0 |= f0;
  }
  res[0] = r0;
  res[1] = r1;
  res[2] = full;
}

static u32 interp_read(Interp *ip, int is1, u32 off) {
  u32 res[3], sm[2];
  switch (off) {
    case 0x00: return ip->accum[0];
    case 0x04: return ip->accum[1];
    case 0x08: return ip->base[0];
    case 0x0c: return ip->base[1];
    case 0x10: return ip->base[2];
    case 0x14: case 0x18: case 0x1c: {
      interp_results(ip, is1, res, sm);
      u32 a0 = ((ip->ctrl[0] >> 17) & 1) ? res[1] : res[0];
      u32 a1 = ((ip->ctrl[1] >> 17) & 1) ? res[0] : res[1];
      ip->accum[0] = a0;
      ip->accum[1] = a1;
      return res[(off - 0x14) >> 2];
    }
    case 0x20: case 0x24: case 0x28:
      interp_results(ip, is1, res, sm);
      return res[(off - 0x20) >> 2];
    case 0x2c: return ip->ctrl[0];
    case 0x30: return ip->ctrl[1];
    case 0x34: interp_results(ip, is1, res, sm); return sm[0];
    case 0x38: interp_results(ip, is1, res, sm); return sm[1];
  }
  return 0;
}

static void interp_write(Interp *ip, u32 off, u32 v) {
  switch (off) {
    case 0x00: ip->accum[0] = v; break;
    case 0x04: ip->accum[1] = v; break;
    case 0x08: ip->base[0] = v; break;
    case 0x0c: ip->base[1] = v; break;
    case 0x10: ip->base[2] = v; break;
    case 0x14: case 0x18: case 0x1c: case 0x20: case 0x24: case 0x28: break;
    case 0x2c: ip->ctrl[0] = v; break;
    case 0x30: ip->ctrl[1] = v; break;
    case 0x34: ip->accum[0] += v; break;
    case 0x38: ip->accum[1] += v; break;
    case 0x3c: {
      u32 lo = v & 0xffff, hi = v >> 16;
      if ((ip->ctrl[0] >> 15) & 1) lo = (u32)(i32)(i16)lo;
      if ((ip->ctrl[1] >> 15) & 1) hi = (u32)(i32)(i16)hi;
      ip->base[0] = lo;
      ip->base[1] = hi;
      break;
    }
  }
}

static void div_compute(Core *c, int is_signed) {
  u32 n = c->div_dividend, d = c->div_divisor;
  if (is_signed) {
    i32 sn = (i32)n, sd = (i32)d;
    if (sd == 0) {
      c->div_quot = sn < 0 ? 1u : 0xffffffffu;
      c->div_rem = n;
    } else if (sn == (i32)0x80000000 && sd == -1) {
      c->div_quot = 0x80000000u;
      c->div_rem = 0;
    } else {
      c->div_quot = (u32)(sn / sd);
      c->div_rem = (u32)(sn % sd);
    }
  } else {
    if (d == 0) {
      c->div_quot = 0xffffffffu;
      c->div_rem = n;
    } else {
      c->div_quot = n / d;
      c->div_rem = n % d;
    }
  }
  c->div_csr = 3;
}

static u32 sio_read(Core *c, u32 a) {
  u32 off = a & 0xfff;
  if (!c) return 0;
  int id = c->id;
  if (off >= 0x100 && off < 0x180) {
    u32 bit = 1u << ((off - 0x100) >> 2);
    if (spinlocks & bit) return 0;
    spinlocks |= bit;
    return bit;
  }
  if (off >= 0x80 && off < 0x100) return interp_read(&c->interp[(off - 0x80) >> 6], (off - 0x80) >> 6, (off - 0x80) & 0x3f);
  switch (off) {
    case 0x000: return (u32)id;
    case 0x004: return ((gpio_out & gpio_oe) | (gpio_in_ext & ~gpio_oe)) & 0x3fffffff;
    case 0x008: return 0;
    case 0x010: return gpio_out;
    case 0x020: return gpio_oe;
    case 0x050: {
      int other = id ^ 1;
      u32 st = 0;
      if (fifo_count[other]) st |= 1;
      if (fifo_count[id] < 8) st |= 2;
      return st | fifo_err[id];
    }
    case 0x058: {
      int other = id ^ 1;
      if (!fifo_count[other]) {
        fifo_err[id] |= 8;
        update_irqs();
        return 0;
      }
      u32 v = fifo[other][fifo_head[other]];
      fifo_head[other] = (fifo_head[other] + 1) & 7;
      fifo_count[other]--;
      update_irqs();
      return v;
    }
    case 0x05c: return spinlocks;
    case 0x060: case 0x068: return c->div_dividend;
    case 0x064: case 0x06c: return c->div_divisor;
    case 0x070: c->div_csr &= ~2u; return c->div_quot;
    case 0x074: return c->div_rem;
    case 0x078: return c->div_csr;
  }
  return 0;
}

static void sio_write(Core *c, u32 a, u32 v) {
  u32 off = a & 0xfff;
  if (!c) return;
  int id = c->id;
  if (off >= 0x100 && off < 0x180) {
    spinlocks &= ~(1u << ((off - 0x100) >> 2));
    return;
  }
  if (off >= 0x80 && off < 0x100) {
    interp_write(&c->interp[(off - 0x80) >> 6], (off - 0x80) & 0x3f, v);
    return;
  }
  u32 was_out = gpio_out, was_oe = gpio_oe;
  switch (off) {
    case 0x010: gpio_out = v & 0x3fffffff; break;
    case 0x014: gpio_out |= v & 0x3fffffff; break;
    case 0x018: gpio_out &= ~v; break;
    case 0x01c: gpio_out ^= v & 0x3fffffff; break;
    case 0x020: gpio_oe = v & 0x3fffffff; break;
    case 0x024: gpio_oe |= v & 0x3fffffff; break;
    case 0x028: gpio_oe &= ~v; break;
    case 0x02c: gpio_oe ^= v & 0x3fffffff; break;
    case 0x050: fifo_err[id] &= ~(v & 0xc); update_irqs(); break;
    case 0x054: fifo_push(id, v); break;
    case 0x060: c->div_dividend = v; div_compute(c, 0); break;
    case 0x064: c->div_divisor = v; div_compute(c, 0); break;
    case 0x068: c->div_dividend = v; div_compute(c, 1); break;
    case 0x06c: c->div_divisor = v; div_compute(c, 1); break;
    case 0x070: c->div_quot = v; c->div_csr = 3; break;
    case 0x074: c->div_rem = v; c->div_csr = 3; break;
  }
  if (pin_watch && (gpio_out != was_out || gpio_oe != was_oe) && !pin_stopped) {
    pin_stopped = 1;
    pin_stop_at = c->cycles;
    c->limit = c->cycles;
  }
}

// ---------------------------------------------------------------- core 1 boot ROM handshake

static void core1_launch(u32 vtor, u32 sp, u32 entry) {
  Core *c = &cores[1];
  c->vtor = vtor;
  c->msp = sp;
  c->r[13] = sp;
  c->control = 0;
  c->ipsr = 0;
  c->pc = entry & ~1u;
  c->state = RUN;
  c->cycles = now;
}

static void fifo_raw_push(int from, u32 v) {
  if (fifo_count[from] >= 8) {
    fifo_err[from] |= 4;  // WOF, seen by the writer
    return;
  }
  fifo[from][(fifo_head[from] + fifo_count[from]) & 7] = v;
  fifo_count[from]++;
}

static void bootrom_core1_feed(void) {
  // core 1's boot ROM: pop each word core 0 sent, answer, launch on 0,0,1,vtor,sp,entry
  Core *c1 = &cores[1];
  while (c1->state == IN_BOOTROM && fifo_count[0] && fifo_count[1] < 8) {
    u32 w = fifo[0][fifo_head[0]];
    fifo_head[0] = (fifo_head[0] + 1) & 7;
    fifo_count[0]--;
    if (w == 0) {
      c1->boot_seq = 0;
      fifo_count[0] = 0;
    } else if (c1->boot_seq == 0) {
      c1->boot_seq = w == 1 ? 1 : 0;
    } else {
      c1->boot_vals[c1->boot_seq - 1] = w;
      c1->boot_seq++;
    }
    fifo_raw_push(1, w);
    cores[0].event = 1;
    if (c1->boot_seq == 4) {
      c1->boot_seq = 0;
      core1_launch(c1->boot_vals[0], c1->boot_vals[1], c1->boot_vals[2]);
    }
  }
}

static void fifo_push(int from, u32 v) {
  fifo_raw_push(from, v);
  if (from == 0 && cores[1].state == IN_BOOTROM) bootrom_core1_feed();
  update_irqs();
}

static void core1_power(int off) {
  Core *c = &cores[1];
  if (off) {
    c->state = HALTED;
    c->halt_reason = 0;
    return;
  }
  // out of reset: the boot ROM drains its FIFO and tells core 0 with a 0
  memset(c->r, 0, sizeof c->r);
  c->active = 0;
  c->active_irq = 0;
  c->ipsr = 0;
  c->primask = 0;
  c->nvic_enable = 0;
  c->nvic_pending = 0;
  c->state = IN_BOOTROM;
  c->boot_seq = 0;
  fifo_count[0] = 0;
  fifo_raw_push(1, 0);
  cores[0].event = 1;
  update_irqs();
}

// ---------------------------------------------------------------- IRQ lines

static u32 irq_common;

static void update_irqs(void) {
  u32 lines = 0;
  if ((timer_intr | timer_intf) & timer_inte) lines |= (timer_intr | timer_intf) & timer_inte;  // TIMER_IRQ_0..3
  if ((dma_intr | dma_intf0) & dma_inte0) lines |= 1u << 11;
  if ((dma_intr | dma_intf1) & dma_inte1) lines |= 1u << 12;
  if (uart_irq(0)) lines |= 1u << 20;
  if (uart_irq(1)) lines |= 1u << 21;
  irq_common = lines;
  cores[0].check = 1;
  cores[1].check = 1;
}

static u32 core_lines(Core *c) {
  u32 l = irq_common;
  // SIO_IRQ_PROC0 = 15, SIO_IRQ_PROC1 = 16: data waiting for this core, or an error
  if (fifo_count[c->id ^ 1] || fifo_err[c->id]) l |= 1u << (15 + c->id);
  return l;
}

// ---------------------------------------------------------------- exceptions

INLINE u32 exc_prio(Core *c, int n) {
  if (n == 2) return (u32)-2;
  if (n == 3) return (u32)-1;
  if (n == 11) return (c->shpr2 >> 24) & 0xc0;
  if (n == 14) return (c->shpr3 >> 16) & 0xc0;
  if (n == 15) return (c->shpr3 >> 24) & 0xc0;
  int irq = n - 16;
  return (c->ipr[irq >> 2] >> ((irq & 3) * 8)) & 0xc0;
}

static i32 exec_prio(Core *c) {
  i32 best = 256;
  u64 act = c->active;
  while (act) {
    int n = __builtin_ctzll(act);
    act &= act - 1;
    i32 p = (i32)exc_prio(c, n);
    if (p < best) best = p;
  }
  if (c->primask && best > 0) best = 0;
  return best;
}

// best pending exception, or 0
static int pending_exc(Core *c, i32 *prio_out) {
  c->nvic_pending |= core_lines(c) & ~c->active_irq;
  int best = 0;
  i32 bp = 1 << 30;
  if (c->pendsv) {
    i32 p = (i32)exc_prio(c, 14);
    if (p < bp) { bp = p; best = 14; }
  }
  if (c->pendst) {
    i32 p = (i32)exc_prio(c, 15);
    if (p < bp) { bp = p; best = 15; }
  }
  u32 pend = c->nvic_pending & c->nvic_enable;
  while (pend) {
    int irq = __builtin_ctz(pend);
    pend &= pend - 1;
    i32 p = (i32)exc_prio(c, irq + 16);
    if (p < bp) { bp = p; best = irq + 16; }
  }
  *prio_out = bp;
  return best;
}

INLINE u32 xpsr_of(Core *c) {
  u32 n = c->nz >> 31, z = c->nz == 0;
  return (n << 31) | (z << 30) | (c->cf << 29) | (c->vf << 28) | (1u << 24) | c->ipsr;
}

INLINE void set_flags_from_xpsr(Core *c, u32 x) {
  u32 n = (x >> 31) & 1, z = (x >> 30) & 1;
  c->nz = z ? 0 : (n ? 0x80000000u : 1);
  c->cf = (x >> 29) & 1;
  c->vf = (x >> 28) & 1;
}

INLINE int using_psp(Core *c) { return c->ipsr == 0 && (c->control & 2); }

static NOINLINE void exc_enter(Core *c, int n, u32 ret_pc) {
  u32 xpsr = xpsr_of(c);
  int psp = using_psp(c);
  u32 sp = c->r[13];
  u32 realign = (sp & 4) ? 1 : 0;
  sp = (sp - 32) & ~7u;
  wr32(sp + 0, c->r[0]);
  wr32(sp + 4, c->r[1]);
  wr32(sp + 8, c->r[2]);
  wr32(sp + 12, c->r[3]);
  wr32(sp + 16, c->r[12]);
  wr32(sp + 20, c->r[14]);
  wr32(sp + 24, ret_pc);
  wr32(sp + 28, (xpsr & ~(1u << 9)) | (realign << 9));
  u32 exc_ret;
  if (c->ipsr) exc_ret = 0xfffffff1u;
  else exc_ret = psp ? 0xfffffffdu : 0xfffffff9u;
  if (psp) {
    c->psp = sp;
    c->r[13] = c->msp;
  } else {
    c->r[13] = sp;
  }
  c->ipsr = (u32)n;
  c->active |= 1ull << n;
  if (n >= 16) {
    c->active_irq |= 1u << (n - 16);
    c->nvic_pending &= ~(1u << (n - 16));
  } else if (n == 14) {
    c->pendsv = 0;
  } else if (n == 15) {
    c->pendst = 0;
  }
  c->r[14] = exc_ret;
  c->pc = rd32(c->vtor + 4u * (u32)n) & ~1u;
  c->event = 1;
  c->check = 1;
}

static void exc_return(Core *c, u32 exc) {
  int n = (int)c->ipsr;
  c->active &= ~(1ull << n);
  if (n >= 16) c->active_irq &= ~(1u << (n - 16));
  c->msp = c->r[13];  // in handler mode the current stack is MSP
  u32 sp;
  if ((exc & 0xf) == 0xd) {
    sp = c->psp;
    c->control |= 2;
  } else {
    sp = c->msp;
    if ((exc & 0xf) == 0x9) c->control &= ~2u;
  }
  c->r[0] = rd32(sp + 0);
  c->r[1] = rd32(sp + 4);
  c->r[2] = rd32(sp + 8);
  c->r[3] = rd32(sp + 12);
  c->r[12] = rd32(sp + 16);
  c->r[14] = rd32(sp + 20);
  u32 pc = rd32(sp + 24);
  u32 xpsr = rd32(sp + 28);
  sp += 32;
  if (xpsr & (1u << 9)) sp += 4;
  set_flags_from_xpsr(c, xpsr);
  if ((exc & 0xf) == 0x1) c->ipsr = xpsr & 0x3f;
  else c->ipsr = 0;
  if ((exc & 0xf) == 0xd) {
    c->psp = sp;
    c->r[13] = sp;
  } else {
    c->msp = sp;
    c->r[13] = sp;
  }
  c->pc = pc & ~1u;
  c->check = 1;
  c->event = 1;
}

static NOINLINE void hard_fault(Core *c, u32 ret_pc) {
  if (c->active & (1ull << 3)) {
    c->state = HALTED;  // lockup
    c->halt_reason = 3;
    return;
  }
  exc_enter(c, 3, ret_pc);
}

// returns 1 if an exception was taken
static int check_exceptions(Core *c) {
  i32 p;
  int n = pending_exc(c, &p);
  if (!n) return 0;
  if (p >= exec_prio(c)) return 0;
  exc_enter(c, n, c->pc);
  return 1;
}

// ---------------------------------------------------------------- PPB (NVIC, SCB, SysTick)

static u32 ppb_read(Core *c, u32 a) {
  if (!c) return 0;
  u32 off = a & 0xffff;
  switch (off) {
    case 0xe010: {
      u32 v = c->syst_csr;
      c->syst_csr &= ~(1u << 16);
      return v;
    }
    case 0xe014: return c->syst_rvr;
    case 0xe018: return c->syst_cvr;
    case 0xe01c: return 0xc0000000u;  // NOREF | SKEW (approximate)
    case 0xe100: return c->nvic_enable;
    case 0xe180: return c->nvic_enable;
    case 0xe200: c->nvic_pending |= core_lines(c) & ~c->active_irq; return c->nvic_pending;
    case 0xe280: return c->nvic_pending;
    case 0xed00: return 0x410cc601u;
    case 0xed04: {
      i32 p;
      int n = pending_exc(c, &p);
      return c->ipsr | ((u32)n << 12) | (c->pendsv ? 1u << 28 : 0) | (c->pendst ? 1u << 26 : 0);
    }
    case 0xed08: return c->vtor;
    case 0xed0c: return 0xfa050000u;
    case 0xed10: return c->scr;
    case 0xed14: return 0x204;
    case 0xed1c: return c->shpr2;
    case 0xed20: return c->shpr3;
    case 0xed90: return 0x800;
  }
  if (off >= 0xe400 && off < 0xe420) return c->ipr[(off - 0xe400) >> 2];
  return 0;
}

static void ppb_write(Core *c, u32 a, u32 v) {
  if (!c) return;
  u32 off = a & 0xffff;
  switch (off) {
    case 0xe010: c->syst_csr = (c->syst_csr & (1u << 16)) | (v & 7); break;
    case 0xe014: c->syst_rvr = v & 0xffffff; break;
    case 0xe018: c->syst_cvr = 0; c->syst_csr &= ~(1u << 16); break;
    case 0xe100: c->nvic_enable |= v; break;
    case 0xe180: c->nvic_enable &= ~v; break;
    case 0xe200: c->nvic_pending |= v; break;
    case 0xe280: c->nvic_pending &= ~v; break;
    case 0xed04:
      if (v & (1u << 28)) c->pendsv = 1;
      if (v & (1u << 27)) c->pendsv = 0;
      if (v & (1u << 26)) c->pendst = 1;
      if (v & (1u << 25)) c->pendst = 0;
      break;
    case 0xed08: c->vtor = v & 0xffffff00u; break;
    case 0xed0c:
      if ((v >> 16) == 0x05fa && (v & 4)) {
        c->state = HALTED;  // SYSRESETREQ: stop; the host can reset
        c->halt_reason = 4;
      }
      break;
    case 0xed10: c->scr = v; break;
    case 0xed1c: c->shpr2 = v; break;
    case 0xed20: c->shpr3 = v; break;
  }
  if (off >= 0xe400 && off < 0xe420) c->ipr[(off - 0xe400) >> 2] = v;
  c->check = 1;
}

// ---------------------------------------------------------------- ROM stubs

// The ROM image holds the tables the SDK reads, and stubs of the form
// "UDF #n; BX LR" that trap into rom_call(n).
static const u16 rom_codes[] = {
    'P' | '3' << 8, 'R' | '3' << 8, 'L' | '3' << 8, 'T' | '3' << 8, 'M' | 'S' << 8, 'S' | '4' << 8,
    'M' | 'C' << 8, 'C' | '4' << 8, 'I' | 'F' << 8, 'E' | 'X' << 8, 'R' | 'E' << 8, 'R' | 'P' << 8,
    'F' | 'C' << 8, 'C' | 'X' << 8, 'U' | 'B' << 8, 'W' | 'V' << 8, 'D' | 'T' << 8, 'D' | 'E' << 8,
};
#define ROM_NCODES (sizeof rom_codes / sizeof rom_codes[0])
#define ROM_FUNC_TABLE 0x100
#define ROM_DATA_TABLE 0x180
#define ROM_LOOKUP 0x200
#define ROM_STUBS 0x300

static void rom_build(void) {
  memset(rom, 0, sizeof rom);
  st32(rom + 0, 0x20042000u);
  st32(rom + 4, ROM_STUBS + 1);
  rom[0x10] = 'M';
  rom[0x11] = 'u';
  rom[0x12] = 1;
  rom[0x13] = 3;  // B2 boot ROM
  st16(rom + 0x14, ROM_FUNC_TABLE);
  st16(rom + 0x16, ROM_DATA_TABLE);
  st16(rom + 0x18, ROM_LOOKUP + 1);
  for (u32 i = 0; i < ROM_NCODES; i++) {
    st16(rom + ROM_FUNC_TABLE + i * 4, rom_codes[i]);
    st16(rom + ROM_FUNC_TABLE + i * 4 + 2, (u16)(ROM_STUBS + i * 4 + 1));
    st16(rom + ROM_STUBS + i * 4, (u16)(0xde00 | i));
    st16(rom + ROM_STUBS + i * 4 + 2, 0x4770);
  }
  st16(rom + ROM_LOOKUP, 0xdeff);
  st16(rom + ROM_LOOKUP + 2, 0x4770);
}

static void guest_memset(u32 d, u32 c, u32 n) {
  u32 off = d - 0x20000000u;
  if (off < SRAM_SIZE && off + n <= SRAM_SIZE) {
    memset(sram + off, (int)c, n);
    for (u32 i = (off >> 1) ? (off >> 1) - 1 : 0; i <= ((off + n) >> 1) && i < SRAM_SIZE / 2; i++) dsram[i].op = 0;
    return;
  }
  for (u32 i = 0; i < n; i++) wr8(d + i, c);
}

static void guest_memcpy(u32 d, u32 s, u32 n) {
  u32 doff = d - 0x20000000u;
  u32 soff = s - 0x20000000u, foff = s - 0x10000000u;
  if (doff < SRAM_SIZE && doff + n <= SRAM_SIZE) {
    const u8 *src = 0;
    if (soff < SRAM_SIZE && soff + n <= SRAM_SIZE) src = sram + soff;
    else if (foff < FLASH_SIZE && foff + n <= FLASH_SIZE) src = flash + foff;
    if (src) {
      memmove(sram + doff, src, n);
      for (u32 i = (doff >> 1) ? (doff >> 1) - 1 : 0; i <= ((doff + n) >> 1) && i < SRAM_SIZE / 2; i++) dsram[i].op = 0;
      return;
    }
  }
  for (u32 i = 0; i < n; i++) wr8(d + i, rd8(s + i));
}

static void flash_invalidate(u32 off, u32 n) {
  for (u32 i = (off >> 1) ? (off >> 1) - 1 : 0; i <= ((off + n) >> 1) && i < FLASH_SIZE / 2; i++) dflash[i].op = 0;
}

static NOINLINE void rom_call(Core *c, u32 n) {
  u32 *r = c->r;
  if (n == 0xff) {  // rom_table_lookup(table, code)
    u32 table = r[0], code = r[1] & 0xffff;
    u32 result = 0;
    for (int i = 0; i < 64; i++) {
      u32 k = rd16(table + i * 4);
      if (!k) break;
      if (k == code) {
        result = rd16(table + i * 4 + 2);
        break;
      }
    }
    r[0] = result;
    return;
  }
  switch (n) {
    case 0: r[0] = (u32)__builtin_popcount(r[0]); break;
    case 1: r[0] = __builtin_bitreverse32(r[0]); break;
    case 2: r[0] = r[0] ? (u32)__builtin_clz(r[0]) : 32; break;
    case 3: r[0] = r[0] ? (u32)__builtin_ctz(r[0]) : 32; break;
    case 4: guest_memset(r[0], r[1] & 0xff, r[2]); break;  // returns ptr in r0 already
    case 5: guest_memset(r[0], r[1] & 0xff, r[2]); break;
    case 6: guest_memcpy(r[0], r[1], r[2]); break;
    case 7: guest_memcpy(r[0], r[1], r[2]); break;
    case 8: case 9: case 12: case 13: break;  // flash connect/exit/flush/enter XIP
    case 10: {  // flash_range_erase(offs, count, block_size, block_cmd)
      u32 off = r[0], cnt = r[1];
      if (off < FLASH_SIZE) {
        if (off + cnt > FLASH_SIZE) cnt = FLASH_SIZE - off;
        memset(flash + off, 0xff, cnt);
        flash_invalidate(off, cnt);
      }
      break;
    }
    case 11: {  // flash_range_program(offs, data, count)
      u32 off = r[0], src = r[1], cnt = r[2];
      if (off < FLASH_SIZE) {
        if (off + cnt > FLASH_SIZE) cnt = FLASH_SIZE - off;
        for (u32 i = 0; i < cnt; i++) flash[off + i] &= (u8)rd8(src + i);
        flash_invalidate(off, cnt);
      }
      break;
    }
    default:
      c->state = HALTED;
      c->halt_reason = 0x100 | n;
      break;
  }
}

// ---------------------------------------------------------------- decoder

static NOINLINE void decode(u32 pc, Dec *d) {
  Core *saved = cur;
  cur = 0;
  u32 h = rd16(pc);
  cur = saved;
  if (pc - 0x20000000u < SRAM_SIZE) code_page[(pc - 0x20000000u) >> CODE_SHIFT] = 1;
  else if (pc - 0x21000000u < SRAM_SIZE) code_page[(pc - 0x21000000u) >> CODE_SHIFT] = 1;
  d->a = d->b = d->c = 0;
  d->imm = 0;
  u32 top5 = h >> 11;
  switch (top5) {
    case 0x00:
      d->a = h & 7; d->b = (h >> 3) & 7; d->imm = (h >> 6) & 31;
      d->op = d->imm ? OP_LSL_I : OP_MOVS_R;
      return;
    case 0x01: d->op = OP_LSR_I; d->a = h & 7; d->b = (h >> 3) & 7; d->imm = (h >> 6) & 31; return;
    case 0x02: d->op = OP_ASR_I; d->a = h & 7; d->b = (h >> 3) & 7; d->imm = (h >> 6) & 31; return;
    case 0x03: {
      u32 o = (h >> 9) & 3;
      d->a = h & 7; d->b = (h >> 3) & 7; d->c = (h >> 6) & 7; d->imm = (h >> 6) & 7;
      d->op = o == 0 ? OP_ADD_R : o == 1 ? OP_SUB_R : o == 2 ? OP_ADD_I3 : OP_SUB_I3;
      return;
    }
    case 0x04: d->op = OP_MOV_I; d->a = (h >> 8) & 7; d->imm = h & 0xff; return;
    case 0x05: d->op = OP_CMP_I; d->a = (h >> 8) & 7; d->imm = h & 0xff; return;
    case 0x06: d->op = OP_ADD_I8; d->a = (h >> 8) & 7; d->imm = h & 0xff; return;
    case 0x07: d->op = OP_SUB_I8; d->a = (h >> 8) & 7; d->imm = h & 0xff; return;
    case 0x08:
      if (!(h & 0x0400)) {
        static const u8 alu[16] = {OP_AND, OP_EOR, OP_LSL_R, OP_LSR_R, OP_ASR_R, OP_ADC, OP_SBC, OP_ROR,
                                   OP_TST, OP_RSB, OP_CMP_R, OP_CMN, OP_ORR, OP_MUL, OP_BIC, OP_MVN};
        d->op = alu[(h >> 6) & 15];
        d->a = h & 7;
        d->b = (h >> 3) & 7;
        return;
      } else {
        u32 o = (h >> 8) & 3;
        u32 rd = (h & 7) | ((h >> 4) & 8), rm = (h >> 3) & 15;
        d->a = (u8)rd;
        d->b = (u8)rm;
        if (o == 0) d->op = OP_ADD_HI;
        else if (o == 1) d->op = OP_CMP_HI;
        else if (o == 2) d->op = OP_MOV_HI;
        else d->op = (h & 0x80) ? OP_BLX : OP_BX;
        return;
      }
    case 0x09: d->op = OP_LDR_LIT; d->a = (h >> 8) & 7; d->imm = ((pc + 4) & ~3u) + (h & 0xff) * 4; return;
    case 0x0a:
    case 0x0b: {
      static const u8 ls[8] = {OP_STR_R, OP_STRH_R, OP_STRB_R, OP_LDRSB_R, OP_LDR_R, OP_LDRH_R, OP_LDRB_R, OP_LDRSH_R};
      d->op = ls[(h >> 9) & 7];
      d->a = h & 7; d->b = (h >> 3) & 7; d->c = (h >> 6) & 7;
      return;
    }
    case 0x0c: d->op = OP_STR_I; d->a = h & 7; d->b = (h >> 3) & 7; d->imm = ((h >> 6) & 31) * 4; return;
    case 0x0d: d->op = OP_LDR_I; d->a = h & 7; d->b = (h >> 3) & 7; d->imm = ((h >> 6) & 31) * 4; return;
    case 0x0e: d->op = OP_STRB_I; d->a = h & 7; d->b = (h >> 3) & 7; d->imm = (h >> 6) & 31; return;
    case 0x0f: d->op = OP_LDRB_I; d->a = h & 7; d->b = (h >> 3) & 7; d->imm = (h >> 6) & 31; return;
    case 0x10: d->op = OP_STRH_I; d->a = h & 7; d->b = (h >> 3) & 7; d->imm = ((h >> 6) & 31) * 2; return;
    case 0x11: d->op = OP_LDRH_I; d->a = h & 7; d->b = (h >> 3) & 7; d->imm = ((h >> 6) & 31) * 2; return;
    case 0x12: d->op = OP_STR_SP; d->a = (h >> 8) & 7; d->imm = (h & 0xff) * 4; return;
    case 0x13: d->op = OP_LDR_SP; d->a = (h >> 8) & 7; d->imm = (h & 0xff) * 4; return;
    case 0x14: d->op = OP_ADR; d->a = (h >> 8) & 7; d->imm = ((pc + 4) & ~3u) + (h & 0xff) * 4; return;
    case 0x15: d->op = OP_ADD_SPI; d->a = (h >> 8) & 7; d->imm = (h & 0xff) * 4; return;
    case 0x16:
    case 0x17:
      if ((h & 0xff00) == 0xb000) { d->op = (h & 0x80) ? OP_SUBSP : OP_ADDSP; d->imm = (h & 0x7f) * 4; return; }
      if ((h & 0xff00) == 0xb200) {
        static const u8 ex[4] = {OP_SXTH, OP_SXTB, OP_UXTH, OP_UXTB};
        d->op = ex[(h >> 6) & 3]; d->a = h & 7; d->b = (h >> 3) & 7; return;
      }
      if ((h & 0xfe00) == 0xb400) { d->op = OP_PUSH; d->imm = (h & 0xff) | ((h & 0x100) ? 1u << 14 : 0); return; }
      if ((h & 0xfe00) == 0xbc00) { d->op = OP_POP; d->imm = (h & 0xff) | ((h & 0x100) ? 1u << 15 : 0); return; }
      if ((h & 0xffef) == 0xb662) { d->op = (h & 0x10) ? OP_CPSID : OP_CPSIE; return; }
      if ((h & 0xffc0) == 0xba00) { d->op = OP_REV; d->a = h & 7; d->b = (h >> 3) & 7; return; }
      if ((h & 0xffc0) == 0xba40) { d->op = OP_REV16; d->a = h & 7; d->b = (h >> 3) & 7; return; }
      if ((h & 0xffc0) == 0xbac0) { d->op = OP_REVSH; d->a = h & 7; d->b = (h >> 3) & 7; return; }
      if ((h & 0xff00) == 0xbe00) { d->op = OP_BKPT; d->imm = h & 0xff; return; }
      if ((h & 0xff0f) == 0xbf00) {
        u32 hint = (h >> 4) & 15;
        d->op = hint == 2 ? OP_WFE : hint == 3 ? OP_WFI : hint == 4 ? OP_SEV : OP_NOP;
        return;
      }
      d->op = OP_UDF; d->imm = 0x1000 | h; return;
    case 0x18: d->op = OP_STM; d->a = (h >> 8) & 7; d->imm = h & 0xff; return;
    case 0x19: d->op = OP_LDM; d->a = (h >> 8) & 7; d->imm = h & 0xff; return;
    case 0x1a:
    case 0x1b: {
      u32 cond = (h >> 8) & 15;
      if (cond == 14) { d->op = OP_UDF; d->imm = h & 0xff; return; }
      if (cond == 15) { d->op = OP_SVC; d->imm = h & 0xff; return; }
      d->op = OP_BCOND; d->a = (u8)cond; d->imm = pc + 4 + (u32)((i32)(i8)(h & 0xff) * 2); return;
    }
    case 0x1c: {
      i32 off = (i32)((h & 0x7ff) << 21) >> 20;
      d->op = OP_B; d->imm = pc + 4 + (u32)off; return;
    }
    case 0x1e: {
      Core *s2 = cur;
      cur = 0;
      u32 h2 = rd16(pc + 2);
      cur = s2;
      if ((h2 & 0xd000) == 0xd000) {
        u32 s = (h >> 10) & 1, j1 = (h2 >> 13) & 1, j2 = (h2 >> 11) & 1;
        u32 i1 = !(j1 ^ s), i2 = !(j2 ^ s);
        u32 imm = (s << 24) | (i1 << 23) | (i2 << 22) | ((h & 0x3ff) << 12) | ((h2 & 0x7ff) << 1);
        i32 off = (i32)(imm << 7) >> 7;
        d->op = OP_BL; d->imm = pc + 4 + (u32)off; return;
      }
      if ((h & 0xfff0) == 0xf380 && (h2 & 0xff00) == 0x8800) { d->op = OP_MSR; d->a = h & 15; d->b = h2 & 0xff; return; }
      if ((h & 0xffff) == 0xf3ef && (h2 & 0xf000) == 0x8000) { d->op = OP_MRS; d->a = (h2 >> 8) & 15; d->b = h2 & 0xff; return; }
      if ((h & 0xfff0) == 0xf3b0 && (h2 & 0xff00) == 0x8f00) { d->op = OP_BARRIER; return; }
      d->op = OP_UDF; d->imm = 0x2000; return;
    }
    default:
      d->op = OP_UDF; d->imm = 0x3000 | h; return;
  }
}

// ---------------------------------------------------------------- execution

INLINE int cond_pass(Core *c, u32 cond) {
  u32 n = c->nz >> 31, z = c->nz == 0, cf = c->cf, v = c->vf;
  switch (cond) {
    case 0: return z;
    case 1: return !z;
    case 2: return cf;
    case 3: return !cf;
    case 4: return n;
    case 5: return !n;
    case 6: return v;
    case 7: return !v;
    case 8: return cf && !z;
    case 9: return !cf || z;
    case 10: return n == v;
    case 11: return n != v;
    case 12: return !z && n == v;
    default: return z || n != v;
  }
}

INLINE u32 add_flags(Core *c, u32 a, u32 b, u32 carry) {
  u64 r = (u64)a + b + carry;
  u32 res = (u32)r;
  c->cf = (u32)(r >> 32);
  c->vf = ((~(a ^ b)) & (a ^ res)) >> 31;
  c->nz = res;
  return res;
}

static NOINLINE void branch_interwork(Core *c, u32 target) {
  if ((target & 0xf0000000u) == 0xf0000000u && c->ipsr) {
    exc_return(c, target);
    return;
  }
  c->pc = target & ~1u;
}

static Dec *dec_ptr(u32 pc) {
  u32 off = pc - 0x10000000u;
  if (off < 0x04000000u) {
    off &= 0xffffff;
    if (off < FLASH_SIZE) return &dflash[off >> 1];
    return 0;
  }
  off = pc - 0x20000000u;
  if (off < SRAM_SIZE) return &dsram[off >> 1];
  off = pc - 0x21000000u;
  if (off < SRAM_SIZE) return &dsram[off >> 1];
  if (pc < ROM_SIZE) return &drom[pc >> 1];
  off = pc - 0x15000000u;
  if (off < XIPRAM_SIZE) return &dxip[off >> 1];
  return 0;
}

static NOINLINE void wake_check(Core *c) {
  if (c->state == SLEEP_WFI) {
    i32 p;
    c->nvic_pending |= core_lines(c) & ~c->active_irq;
    if ((c->nvic_pending & c->nvic_enable) || c->pendsv || c->pendst) c->state = RUN;
    (void)p;
  } else if (c->state == SLEEP_WFE) {
    i32 p;
    if (c->event) {
      c->event = 0;
      c->state = RUN;
    } else {
      int n = pending_exc(c, &p);
      if (n && p < exec_prio(c)) c->state = RUN;
      else if (n && (c->scr & 0x10)) c->state = RUN;  // SEVONPEND
    }
  }
}

// block entry counting: a pc entered often enough is queued for the JIT
#define JIT_HOT 64
#define JIT_REQ_MAX 4096
static u16 heat[65536];
static u32 jit_req[JIT_REQ_MAX], jit_req_n, jit_enabled;
#define HEAT(t) do { if (jit_enabled) { u32 h_ = ((t) >> 1) & 0xffff; if (++heat[h_] >= JIT_HOT) { heat[h_] = 0; Dec *dd_ = dec_ptr(t); if (dd_ && dd_->op != OP_JIT && jit_req_n < JIT_REQ_MAX) jit_req[jit_req_n++] = (t); } } } while (0)
typedef void (*jitfn)(Core *);

#define SYNC_OUT (c->nz = NZ, c->cf = CF, c->vf = VF, c->pc = PC, c->cycles = CYC)
#define SYNC_IN (NZ = c->nz, CF = c->cf, VF = c->vf, PC = c->pc, CYC = c->cycles, LIM = c->limit)
#define ADDF(x, y, cy) add_flags_l(&NZ, &CF, &VF, x, y, cy)
// memory access from the interpreter: inline RAM/flash, otherwise publish the
// cycle count and pc for the peripheral models and re-read the slice limit
#define SLOWCALL(e) (c->cycles = CYC, c->pc = PC, e)
#define RD32(x) ({ u32 a_ = (x), v_; if (a_ - 0x20000000u < SRAM_SIZE) v_ = ld32(sram + (a_ - 0x20000000u)); else if (a_ - 0x10000000u < FLASH_SIZE) v_ = ld32(flash + (a_ - 0x10000000u)); else { SLOWCALL(0); v_ = slow_read32(a_); LIM = c->limit; } v_; })
#define RD16(x) ({ u32 a_ = (x), v_; if (a_ - 0x20000000u < SRAM_SIZE) v_ = ld16(sram + (a_ - 0x20000000u)); else if (a_ - 0x10000000u < FLASH_SIZE) v_ = ld16(flash + (a_ - 0x10000000u)); else { SLOWCALL(0); v_ = slow_read16(a_); LIM = c->limit; } v_; })
#define RD8(x) ({ u32 a_ = (x), v_; if (a_ - 0x20000000u < SRAM_SIZE) v_ = sram[a_ - 0x20000000u]; else if (a_ - 0x10000000u < FLASH_SIZE) v_ = flash[a_ - 0x10000000u]; else { SLOWCALL(0); v_ = slow_read8(a_); LIM = c->limit; } v_; })
#define WR32(x, v) do { u32 a_ = (x), o_ = a_ - 0x20000000u; if (o_ < SRAM_SIZE) { st32(sram + o_, (v)); inval_sram(o_); } else { SLOWCALL(0); slow_write32(a_, (v)); LIM = c->limit; } } while (0)
#define WR16(x, v) do { u32 a_ = (x), o_ = a_ - 0x20000000u; if (o_ < SRAM_SIZE) { st16(sram + o_, (u16)(v)); inval_sram(o_); } else { SLOWCALL(0); slow_write16(a_, (v)); LIM = c->limit; } } while (0)
#define WR8(x, v) do { u32 a_ = (x), o_ = a_ - 0x20000000u; if (o_ < SRAM_SIZE) { sram[o_] = (u8)(v); inval_sram(o_ & ~1u); } else { SLOWCALL(0); slow_write8(a_, (v)); LIM = c->limit; } } while (0)

INLINE int cond_pass_l(u32 nz, u32 cf, u32 v, u32 cond) {
  u32 n = nz >> 31, z = nz == 0;
  switch (cond) {
    case 0: return z;
    case 1: return !z;
    case 2: return cf;
    case 3: return !cf;
    case 4: return n;
    case 5: return !n;
    case 6: return v;
    case 7: return !v;
    case 8: return cf && !z;
    case 9: return !cf || z;
    case 10: return n == v;
    case 11: return n != v;
    case 12: return !z && n == v;
    default: return z || n != v;
  }
}

INLINE u32 add_flags_l(u32 *nz, u32 *cf, u32 *vf, u32 a, u32 b, u32 carry) {
  u64 r = (u64)a + b + carry;
  u32 res = (u32)r;
  *cf = (u32)(r >> 32);
  *vf = ((~(a ^ b)) & (a ^ res)) >> 31;
  *nz = res;
  return res;
}

static void run_core(Core *c, u64 limit) {
  cur = c;
  c->limit = limit;
  if (c->state != RUN) wake_check(c);
  if (c->state != RUN) {
    if (c->cycles < limit) c->cycles = limit;
    cur = 0;
    return;
  }
  c->check = 1;
  u32 *r = c->r;
  u64 start = c->cycles;
  u32 NZ, CF, VF, PC;
  u64 CYC, LIM;
  SYNC_IN;
  while (CYC < LIM) {
    if (c->check) {
      c->check = 0;
      SYNC_OUT; check_exceptions(c); SYNC_IN;
      if (c->state != RUN) break;
    }
    u32 pc = PC;
    Dec *d = dec_ptr(pc);
    if (!d) {
      SYNC_OUT; bad(pc); SYNC_IN;
      SYNC_OUT; hard_fault(c, pc); SYNC_IN;
      if (c->state != RUN) break;
      CYC++;
      continue;
    }
    if (d->op == OP_NONE) decode(pc, d);
#ifdef RP_DEBUG
    if (pc == watch_pc) {
      u32 wp = watch_n++ & 63;
      for (int i = 0; i < 8; i++) watch_r[wp][i] = r[i];
    }
    if (trace_on && c->id == 0) {
      u32 tp = trace_pos++ & 63;
      trace_pc[tp] = pc;
      trace_r[tp][0] = r[0]; trace_r[tp][1] = r[1]; trace_r[tp][2] = r[2]; trace_r[tp][3] = r[3];
    }
#endif
    u32 a = d->a, b = d->b;
    u32 npc = pc + 2;
    CYC++;
    switch (d->op) {
      case OP_MOVS_R: { u32 v = r[b]; r[a] = v; NZ = v; break; }
      case OP_LSL_I: { u32 v = r[b]; u32 s = d->imm; CF = (v >> (32 - s)) & 1; v <<= s; r[a] = v; NZ = v; break; }
      case OP_LSR_I: {
        u32 v = r[b], s = d->imm;
        if (!s) { CF = v >> 31; v = 0; } else { CF = (v >> (s - 1)) & 1; v >>= s; }
        r[a] = v; NZ = v; break;
      }
      case OP_ASR_I: {
        u32 v = r[b], s = d->imm;
        if (!s) { CF = v >> 31; v = (u32)((i32)v >> 31); } else { CF = (v >> (s - 1)) & 1; v = (u32)((i32)v >> s); }
        r[a] = v; NZ = v; break;
      }
      case OP_ADD_R: r[a] = ADDF(r[b], r[d->c], 0); break;
      case OP_SUB_R: r[a] = ADDF(r[b], ~r[d->c], 1); break;
      case OP_ADD_I3: r[a] = ADDF(r[b], d->imm, 0); break;
      case OP_SUB_I3: r[a] = ADDF(r[b], ~d->imm, 1); break;
      case OP_MOV_I: r[a] = d->imm; NZ = d->imm; break;
      case OP_CMP_I: ADDF(r[a], ~d->imm, 1); break;
      case OP_ADD_I8: r[a] = ADDF(r[a], d->imm, 0); break;
      case OP_SUB_I8: r[a] = ADDF(r[a], ~d->imm, 1); break;
      case OP_AND: { u32 v = r[a] & r[b]; r[a] = v; NZ = v; break; }
      case OP_EOR: { u32 v = r[a] ^ r[b]; r[a] = v; NZ = v; break; }
      case OP_LSL_R: {
        u32 s = r[b] & 0xff, v = r[a];
        if (s) {
          if (s < 32) { CF = (v >> (32 - s)) & 1; v <<= s; }
          else { CF = s == 32 ? v & 1 : 0; v = 0; }
        }
        r[a] = v; NZ = v; break;
      }
      case OP_LSR_R: {
        u32 s = r[b] & 0xff, v = r[a];
        if (s) {
          if (s < 32) { CF = (v >> (s - 1)) & 1; v >>= s; }
          else { CF = s == 32 ? v >> 31 : 0; v = 0; }
        }
        r[a] = v; NZ = v; break;
      }
      case OP_ASR_R: {
        u32 s = r[b] & 0xff, v = r[a];
        if (s) {
          if (s < 32) { CF = (v >> (s - 1)) & 1; v = (u32)((i32)v >> s); }
          else { CF = v >> 31; v = (u32)((i32)v >> 31); }
        }
        r[a] = v; NZ = v; break;
      }
      case OP_ADC: r[a] = ADDF(r[a], r[b], CF); break;
      case OP_SBC: r[a] = ADDF(r[a], ~r[b], CF); break;
      case OP_ROR: {
        u32 s = r[b] & 0xff, v = r[a];
        if (s) {
          s &= 31;
          if (s) v = (v >> s) | (v << (32 - s));
          CF = v >> 31;
        }
        r[a] = v; NZ = v; break;
      }
      case OP_TST: NZ = r[a] & r[b]; break;
      case OP_RSB: r[a] = ADDF(0, ~r[b], 1); break;
      case OP_CMP_R: ADDF(r[a], ~r[b], 1); break;
      case OP_CMN: ADDF(r[a], r[b], 0); break;
      case OP_ORR: { u32 v = r[a] | r[b]; r[a] = v; NZ = v; break; }
      case OP_MUL: { u32 v = r[a] * r[b]; r[a] = v; NZ = v; break; }
      case OP_BIC: { u32 v = r[a] & ~r[b]; r[a] = v; NZ = v; break; }
      case OP_MVN: { u32 v = ~r[b]; r[a] = v; NZ = v; break; }
      case OP_ADD_HI: {
        u32 x = a == 15 ? pc + 4 : r[a];
        u32 y = b == 15 ? pc + 4 : r[b];
        u32 v = x + y;
        if (a == 15) { npc = v & ~1u; if (a == 15) HEAT(npc); }
        else if (a == 13) r[13] = v & ~3u;
        else r[a] = v;
        break;
      }
      case OP_CMP_HI: {
        u32 x = a == 15 ? pc + 4 : r[a];
        u32 y = b == 15 ? pc + 4 : r[b];
        ADDF(x, ~y, 1);
        break;
      }
      case OP_MOV_HI: {
        u32 v = b == 15 ? pc + 4 : r[b];
        if (a == 15) npc = v & ~1u; if (a == 15) HEAT(npc);
        else if (a == 13) r[13] = v & ~3u;
        else r[a] = v;
        break;
      }
      case OP_BX: {
        u32 t = b == 15 ? pc + 4 : r[b];
        PC = npc;
        SYNC_OUT; branch_interwork(c, t); SYNC_IN;
        HEAT(PC); continue;
      }
      case OP_BLX: {
        u32 t = r[b];
        r[14] = (pc + 2) | 1;
        PC = t & ~1u;
        HEAT(PC); continue;
      }
      case OP_LDR_LIT: r[a] = RD32(d->imm); break;
      case OP_STR_R: WR32(r[b] + r[d->c], r[a]); break;
      case OP_STRH_R: WR16(r[b] + r[d->c], r[a]); break;
      case OP_STRB_R: WR8(r[b] + r[d->c], r[a]); break;
      case OP_LDRSB_R: r[a] = (u32)(i32)(i8)RD8(r[b] + r[d->c]); break;
      case OP_LDR_R: r[a] = RD32(r[b] + r[d->c]); break;
      case OP_LDRH_R: r[a] = RD16(r[b] + r[d->c]); break;
      case OP_LDRB_R: r[a] = RD8(r[b] + r[d->c]); break;
      case OP_LDRSH_R: r[a] = (u32)(i32)(i16)RD16(r[b] + r[d->c]); break;
      case OP_STR_I: WR32(r[b] + d->imm, r[a]); break;
      case OP_LDR_I: r[a] = RD32(r[b] + d->imm); break;
      case OP_STRB_I: WR8(r[b] + d->imm, r[a]); break;
      case OP_LDRB_I: r[a] = RD8(r[b] + d->imm); break;
      case OP_STRH_I: WR16(r[b] + d->imm, r[a]); break;
      case OP_LDRH_I: r[a] = RD16(r[b] + d->imm); break;
      case OP_STR_SP: WR32(r[13] + d->imm, r[a]); break;
      case OP_LDR_SP: r[a] = RD32(r[13] + d->imm); break;
      case OP_ADR: r[a] = d->imm; break;
      case OP_ADD_SPI: r[a] = r[13] + d->imm; break;
      case OP_ADDSP: r[13] += d->imm; break;
      case OP_SUBSP: r[13] -= d->imm; break;
      case OP_SXTH: r[a] = (u32)(i32)(i16)r[b]; break;
      case OP_SXTB: r[a] = (u32)(i32)(i8)r[b]; break;
      case OP_UXTH: r[a] = r[b] & 0xffff; break;
      case OP_UXTB: r[a] = r[b] & 0xff; break;
      case OP_PUSH: {
        u32 list = d->imm;
        u32 n = (u32)__builtin_popcount(list);
        u32 addr = r[13] - 4 * n;
        r[13] = addr;
        for (int i = 0; i < 8; i++)
          if ((list >> i) & 1) { WR32(addr, r[i]); addr += 4; }
        if (list & (1u << 14)) WR32(addr, r[14]);
        break;
      }
      case OP_POP: {
        u32 list = d->imm;
        u32 addr = r[13];
        for (int i = 0; i < 8; i++)
          if ((list >> i) & 1) { r[i] = RD32(addr); addr += 4; }
        if (list & (1u << 15)) {
          u32 t = RD32(addr);
          addr += 4;
          r[13] = addr;
          PC = npc;
          SYNC_OUT; branch_interwork(c, t); SYNC_IN;
          HEAT(PC); continue;
        }
        r[13] = addr;
        break;
      }
      case OP_CPSIE: c->primask = 0; c->check = 1; break;
      case OP_CPSID: c->primask = 1; break;
      case OP_REV: r[a] = __builtin_bswap32(r[b]); break;
      case OP_REV16: { u32 v = r[b]; r[a] = ((v & 0x00ff00ffu) << 8) | ((v >> 8) & 0x00ff00ffu); break; }
      case OP_REVSH: { u32 v = r[b]; r[a] = (u32)(i32)(i16)(((v & 0xff) << 8) | ((v >> 8) & 0xff)); break; }
      case OP_BKPT:
        c->state = HALTED;
        c->halt_reason = 0x200 | d->imm;
        PC = pc;
        goto out;
      case OP_NOP: break;
      case OP_SEV: cores[0].event = 1; cores[1].event = 1; break;
      case OP_WFE:
        PC = npc;
        if (c->event) { c->event = 0; continue; }
        c->state = SLEEP_WFE;
        SYNC_OUT; wake_check(c); SYNC_IN;
        if (c->state != RUN) goto out;
        continue;
      case OP_WFI:
        PC = npc;
        c->state = SLEEP_WFI;
        SYNC_OUT; wake_check(c); SYNC_IN;
        if (c->state != RUN) goto out;
        continue;
      case OP_STM: {
        u32 list = d->imm, addr = r[a];
        for (int i = 0; i < 8; i++)
          if ((list >> i) & 1) { WR32(addr, r[i]); addr += 4; }
        r[a] = addr;
        break;
      }
      case OP_LDM: {
        u32 list = d->imm, addr = r[a];
        for (int i = 0; i < 8; i++)
          if ((list >> i) & 1) { r[i] = RD32(addr); addr += 4; }
        if (!((list >> a) & 1)) r[a] = addr;
        break;
      }
      case OP_BCOND:
        if (cond_pass_l(NZ, CF, VF, a)) npc = d->imm;
        HEAT(npc); break;
      case OP_B: npc = d->imm; HEAT(npc); break;
      case OP_BL:
        r[14] = (pc + 4) | 1;
        npc = d->imm;
        HEAT(npc);
        break;
      case OP_SVC:
        PC = npc;
        SYNC_OUT; exc_enter(c, 11, npc); SYNC_IN;
        continue;
      case OP_MSR: {
        u32 v = r[a];
        switch (b) {
          case 0: case 1: case 2: case 3: { u32 n_ = (v >> 31) & 1, z_ = (v >> 30) & 1; NZ = z_ ? 0 : (n_ ? 0x80000000u : 1); CF = (v >> 29) & 1; VF = (v >> 28) & 1; } break;
          case 8: if (using_psp(c)) c->msp = v & ~3u; else r[13] = v & ~3u; break;
          case 9: if (using_psp(c)) r[13] = v & ~3u; else c->psp = v & ~3u; break;
          case 16: c->primask = v & 1; c->check = 1; break;
          case 20:
            if (c->ipsr == 0) {
              int was = using_psp(c);
              c->control = v & 3;
              int now_psp = using_psp(c);
              if (was != now_psp) {
                if (now_psp) { c->msp = r[13]; r[13] = c->psp; }
                else { c->psp = r[13]; r[13] = c->msp; }
              }
            }
            break;
        }
        npc = pc + 4;
        break;
      }
      case OP_MRS: {
        u32 v = 0;
        switch (b) {
          case 0: case 1: case 2: case 3: case 5: case 6: case 7:
            if (b < 4) v = ((NZ >> 31) << 31) | ((u32)(NZ == 0) << 30) | (CF << 29) | (VF << 28);
            if (b & 1) v |= c->ipsr;
            break;
          case 8: v = using_psp(c) ? c->msp : r[13]; break;
          case 9: v = using_psp(c) ? r[13] : c->psp; break;
          case 16: v = c->primask; break;
          case 20: v = c->control; break;
        }
        r[a] = v;
        npc = pc + 4;
        break;
      }
      case OP_BARRIER: npc = pc + 4; break;
      case OP_JIT:
        if ((pc >> 24) != a) { decode(pc, d); CYC--; continue; }
        CYC--;
        SYNC_OUT;
        ((jitfn)(uintptr_t)d->imm)(c);
        SYNC_IN;
        HEAT(PC);
        if (c->state != RUN) goto out;
        continue;
      case OP_UDF:
        if (pc < ROM_SIZE && d->imm < 0x100) {
          PC = npc;
          SYNC_OUT; rom_call(c, d->imm); SYNC_IN;
          if (c->state != RUN) goto out;
          continue;
        }
        SYNC_OUT; hard_fault(c, pc); SYNC_IN;
        if (c->state != RUN) goto out;
        continue;
      default:
        SYNC_OUT; hard_fault(c, pc); SYNC_IN;
        if (c->state != RUN) goto out;
        continue;
    }
    PC = npc;
  }
out:
  SYNC_OUT;
  c->instructions += c->cycles - start;
  if (c->state != RUN && c->cycles < limit) c->cycles = limit;
  cur = 0;
}

// ---------------------------------------------------------------- SysTick

static void systick_advance(Core *c, u64 elapsed) {
  if (!(c->syst_csr & 1) || !elapsed) return;
  u64 period = (u64)c->syst_rvr + 1;
  u64 cv = c->syst_cvr;
  if (elapsed <= cv) {
    c->syst_cvr = (u32)(cv - elapsed);
    return;
  }
  u64 rest = elapsed - cv;
  c->syst_cvr = (u32)(c->syst_rvr - ((rest - 1) % period));
  c->syst_csr |= 1u << 16;
  if (c->syst_csr & 2) {
    c->pendst = 1;
    c->check = 1;
  }
}

static u64 systick_next(Core *c) {
  if ((c->syst_csr & 3) != 3) return ~0ull;
  return now + c->syst_cvr + 1;
}

// ---------------------------------------------------------------- scheduler

#define QUANTUM 4096

static u64 total_instructions;

EXPORT(rp_run) u32 rp_run(u32 cycles) {
  u64 target = now + cycles;
  u64 before = cores[0].instructions + cores[1].instructions;
  while (now < target) {
    timer_check();
    update_irqs();
    u64 next = now + QUANTUM;
    if (next > target) next = target;
    u64 ev = timer_next_event();
    if (ev > now && ev < next) next = ev;
    for (int i = 0; i < 2; i++) {
      u64 st = systick_next(&cores[i]);
      if (st > now && st < next) next = st;
    }
    int awake = 0;
    for (int i = 0; i < 2; i++) {
      Core *c = &cores[i];
      if (c->state == SLEEP_WFI || c->state == SLEEP_WFE) wake_check(c);
      if (c->state == RUN) awake = 1;
    }
    if (!awake) {
      // nothing runs until the next timer event: skip ahead
      u64 skip = target;
      if (ev > now && ev < skip) skip = ev;
      for (int i = 0; i < 2; i++) {
        u64 st = systick_next(&cores[i]);
        if (st > now && st < skip) skip = st;
      }
      if (ev <= now) skip = now + 1;
      next = skip;
    }
    u64 prev = now;
    for (int i = 0; i < 2; i++) {
      Core *c = &cores[i];
      if (c->cycles < prev) c->cycles = prev;
      if (c->state == HALTED || c->state == IN_BOOTROM) {
        c->cycles = next;
        continue;
      }
      run_core(c, next);
      if (pin_stopped && pin_stop_at < next) next = pin_stop_at;
    }
    if (prof_on) {
      prof_pc[prof_n++ & 0xffff] = cores[0].state == RUN ? cores[0].pc : 0;
      prof_pc[prof_n++ & 0xffff] = cores[1].state == RUN ? cores[1].pc | 1 : 1;
    }
    now = next;
    for (int i = 0; i < 2; i++) systick_advance(&cores[i], now - prev);
    if (now - time_base_cycles > 0x100000000ull) rebase_time(now);
    if (pin_stopped) break;
  }
  u64 done = cores[0].instructions + cores[1].instructions - before;
  total_instructions += done;
  return (u32)done;
}

// ---------------------------------------------------------------- host interface

static void core_reset(Core *c, int id) {
  memset(c, 0, sizeof *c);
  c->id = id;
}

EXPORT(rp_reset) void rp_reset(void) {
  timer_skew = 0;
  rom_build();
  memset(sram, 0, sizeof sram);
  memset(dsram, 0, sizeof dsram);
  memset(code_page, 0, sizeof code_page);
  memset(drom, 0, sizeof drom);
  memset(dflash, 0, sizeof dflash);
  memset(dxip, 0, sizeof dxip);
  memset(apb, 0, sizeof apb);
  memset(ahb_misc, 0, sizeof ahb_misc);
  memset(uart, 0, sizeof uart);
  memset(spi, 0, sizeof spi);
  memset(dma, 0, sizeof dma);
  memset(pio, 0, sizeof pio);
  dma_paced = 0;
  i2s_count = i2s_hz = 0;
  dma_intr = dma_inte0 = dma_intf0 = dma_inte1 = dma_intf1 = 0;
  timer_armed = timer_intr = timer_inte = timer_intf = 0;
  fifo_count[0] = fifo_count[1] = fifo_head[0] = fifo_head[1] = 0;
  fifo_err[0] = fifo_err[1] = 0;
  spinlocks = 0;
  gpio_out = gpio_oe = 0;
  resets_reset = 0x01ffffff;
  psm_frce_off = 0;
  clk_sys_hz = 12000000;
  now = 0;
  time_base_cycles = 0;
  time_base_us = 0;
  bad_count = bad_addr = bad_pc = 0;
  total_instructions = 0;
  lcd_reset();
  memset(lcd_fb, 0, sizeof lcd_fb);
  lcd_writes = lcd_frames = 0;
  core_reset(&cores[0], 0);
  core_reset(&cores[1], 1);
  // stand-in for boot stage 2: XIP is on, jump through the vector table after it
  Core *c = &cores[0];
  c->vtor = 0x10000100u;
  c->msp = ld32(flash + 0x100);
  c->r[13] = c->msp;
  c->pc = ld32(flash + 0x104) & ~1u;
  c->state = RUN;
  cores[1].state = IN_BOOTROM;
  update_irqs();
}

EXPORT(rp_flash) u8 *rp_flash(void) { return flash; }
EXPORT(rp_flash_size) u32 rp_flash_size(void) { return FLASH_SIZE; }
EXPORT(rp_sram) u8 *rp_sram(void) { return sram; }
EXPORT(rp_set_hz) void rp_set_hz(u32 hz) {
  rebase_time(now);
  hz_override = hz;
}
EXPORT(rp_clk_sys) u32 rp_clk_sys(void) { return clk_sys_hz; }
EXPORT(rp_time_us_lo) u32 rp_time_us_lo(void) { return (u32)cycles_to_us(now); }
EXPORT(rp_time_us_hi) u32 rp_time_us_hi(void) { return (u32)(cycles_to_us(now) >> 32); }
EXPORT(rp_instr_lo) u32 rp_instr_lo(void) { return (u32)total_instructions; }
EXPORT(rp_instr_hi) u32 rp_instr_hi(void) { return (u32)(total_instructions >> 32); }

EXPORT(rp_core_pc) u32 rp_core_pc(int i) { return cores[i & 1].pc; }
EXPORT(rp_core_reg) u32 rp_core_reg(int i, int r) { return cores[i & 1].r[r & 15]; }
EXPORT(rp_core_state) u32 rp_core_state(int i) { return (u32)cores[i & 1].state | (cores[i & 1].halt_reason << 8) | (cores[i & 1].ipsr << 24); }

EXPORT(rp_bad_count) u32 rp_bad_count(void) { return bad_count; }
EXPORT(rp_bad_addr) u32 rp_bad_addr(void) { return bad_addr; }
EXPORT(rp_bad_pc) u32 rp_bad_pc(void) { return bad_pc; }

EXPORT(rp_uart_tx) u8 *rp_uart_tx(int i) { return uart[i & 1].tx; }
EXPORT(rp_uart_tx_len) u32 rp_uart_tx_len(int i) { return uart[i & 1].tx_len; }
EXPORT(rp_uart_tx_clear) void rp_uart_tx_clear(int i) { uart[i & 1].tx_len = 0; }
EXPORT(rp_uart_rx) int rp_uart_rx(int i, u32 byte) {
  Uart *u = &uart[i & 1];
  if (u->rx_count >= UART_RX_CAP) return 0;
  u->rx[(u->rx_head + u->rx_count) % UART_RX_CAP] = (u8)byte;
  u->rx_count++;
  update_irqs();
  return 1;
}

EXPORT(rp_gpio_out) u32 rp_gpio_out(void) { return gpio_out; }
EXPORT(rp_gpio_oe) u32 rp_gpio_oe(void) { return gpio_oe; }
EXPORT(rp_gpio_in) void rp_gpio_in(u32 v) { gpio_in_ext = v; }
EXPORT(rp_pin_watch) void rp_pin_watch(u32 on) { pin_watch = on; pin_stopped = 0; }
// Whether the last rp_run stopped where the pins changed; clears it.
EXPORT(rp_pin_stopped) u32 rp_pin_stopped(void) { u32 s = pin_stopped; pin_stopped = 0; return s; }
EXPORT(rp_cycles_lo) u32 rp_cycles_lo(void) { return (u32)now; }
EXPORT(rp_cycles_hi) u32 rp_cycles_hi(void) { return (u32)(now >> 32); }

// The GPIOs the panel's pins are wired to, -1 for CS tied low or RES tied high.
EXPORT(rp_lcd_attach) void rp_lcd_attach(int sck, int sda, int dc, int cs, int rst) {
  lcd_sck = sck;
  lcd_sda = sda;
  lcd_dc = dc;
  lcd_cs = cs;
  lcd_rst = rst;
}
// The GPIOs an I2S amplifier's pins are wired to, -1 for none.
EXPORT(rp_i2s_attach) void rp_i2s_attach(int din, int bclk, int lrc) {
  i2s_din = din;
  i2s_bclk = bclk;
  i2s_lrc = lrc;
}
EXPORT(rp_i2s_buf) u32 *rp_i2s_buf(void) { return i2s_buf; }
EXPORT(rp_i2s_cap) u32 rp_i2s_cap(void) { return I2S_CAP; }
EXPORT(rp_i2s_count) u32 rp_i2s_count(void) { return i2s_count; }
EXPORT(rp_i2s_hz) u32 rp_i2s_hz(void) { return i2s_hz; }
EXPORT(rp_lcd_fb) u16 *rp_lcd_fb(void) { return lcd_fb; }
EXPORT(rp_lcd_writes) u32 rp_lcd_writes(void) { return lcd_writes; }
EXPORT(rp_lcd_frames) u32 rp_lcd_frames(void) { return lcd_frames; }
EXPORT(rp_lcd_status) u32 rp_lcd_status(void) { return lcd_on | (lcd_inverted << 1) | (lcd_madctl << 8); }

// ---------------------------------------------------------------- test hooks (differential fuzzing)

EXPORT(rp_test_set_reg) void rp_test_set_reg(int r, u32 v) { cores[0].r[r & 15] = v; }
EXPORT(rp_test_set_pc) void rp_test_set_pc(u32 pc) {
  cores[0].pc = pc;
  cores[0].state = RUN;
  cores[0].ipsr = 0;
  cores[0].primask = 1;  // keep interrupts out of single steps
}
EXPORT(rp_test_set_flags) void rp_test_set_flags(u32 x) { set_flags_from_xpsr(&cores[0], x); }
EXPORT(rp_test_flags) u32 rp_test_flags(void) { return xpsr_of(&cores[0]) & 0xf0000000u; }
EXPORT(rp_test_step) void rp_test_step(void) {
  Core *c = &cores[0];
  memset(dsram, 0, sizeof dsram);
  memset(code_page, 0, sizeof code_page);
  run_core(c, c->cycles + 1);
}
EXPORT(rp_test_interp_write) void rp_test_interp_write(int i, u32 off, u32 v) { interp_write(&cores[0].interp[i & 1], off, v); }
EXPORT(rp_test_interp_read) u32 rp_test_interp_read(int i, u32 off) { return interp_read(&cores[0].interp[i & 1], i & 1, off); }

EXPORT(rp_first_bad) u32 rp_first_bad(int what) {
  switch (what) {
    case 0: return first_bad_addr;
    case 1: return first_bad_pc;
    case 2: return first_bad_lr;
    case 3: return first_bad_core;
    default: return (u32)(first_bad_instr / 1000);
  }
}

EXPORT(rp_trace) void rp_trace(int on) { trace_on = (u32)on; }
EXPORT(rp_trace_get) u32 rp_trace_get(int i, int what) {
  u32 k = (trace_pos + (u32)i) & 63;
  return what < 0 ? trace_pc[k] : trace_r[k][what & 3];
}

EXPORT(rp_watch) void rp_watch(u32 pc) { watch_pc = pc; watch_n = 0; }
EXPORT(rp_watch_n) u32 rp_watch_n(void) { return watch_n; }
EXPORT(rp_watch_get) u32 rp_watch_get(int i, int reg) { return watch_r[(u32)i & 63][reg & 7]; }

EXPORT(rp_prof) void rp_prof(int on) { prof_on = (u32)on; prof_n = 0; }
EXPORT(rp_prof_n) u32 rp_prof_n(void) { return prof_n; }
EXPORT(rp_prof_buf) u32 *rp_prof_buf(void) { return prof_pc; }

// ---------------------------------------------------------------- JIT support (the compiler is jit.mjs)

static Dec scratch_dec;
EXPORT(rp_jit_enable) void rp_jit_enable(int on) { jit_enabled = (u32)on; }
EXPORT(rp_jit_req_n) u32 rp_jit_req_n(void) { return jit_req_n; }
EXPORT(rp_jit_req_buf) u32 *rp_jit_req_buf(void) { return jit_req; }
EXPORT(rp_jit_req_clear) void rp_jit_req_clear(void) { jit_req_n = 0; }
// decode without touching the cache; returns a pointer to {op,a,b,c,imm}
EXPORT(rp_jit_decode) Dec *rp_jit_decode(u32 pc) {
  if (!dec_ptr(pc)) return 0;
  decode(pc, &scratch_dec);
  return &scratch_dec;
}
// install table index fn for the block [pc, end)
EXPORT(rp_jit_install) void rp_jit_install(u32 pc, u32 fn, u32 end) {
  Dec *d = dec_ptr(pc);
  if (!d) return;
  if (pc - 0x20000000u < SRAM_SIZE) {
    for (u32 a = pc; a < end; a += 1u << CODE_SHIFT) code_page[(a - 0x20000000u) >> CODE_SHIFT] = 1;
    code_page[(end - 1 - 0x20000000u) >> CODE_SHIFT] = 1;
  }
  d->op = OP_JIT;
  d->a = (u8)(pc >> 24);
  d->imm = fn;
}
EXPORT(rp_jit_rd32) u32 rp_jit_rd32(u32 a) { return slow_read32(a); }
EXPORT(rp_jit_rd16) u32 rp_jit_rd16(u32 a) { return slow_read16(a); }
EXPORT(rp_jit_rd8) u32 rp_jit_rd8(u32 a) { return slow_read8(a); }
EXPORT(rp_jit_wr32) void rp_jit_wr32(u32 a, u32 v) { wr32(a, v); }
EXPORT(rp_jit_wr16) void rp_jit_wr16(u32 a, u32 v) { wr16(a, v); }
EXPORT(rp_jit_wr8) void rp_jit_wr8(u32 a, u32 v) { wr8(a, v); }
EXPORT(rp_jit_inval) void rp_jit_inval(u32 off) { inval_code_page(off); }
EXPORT(rp_jit_bx) void rp_jit_bx(Core *c, u32 t) { branch_interwork(c, t); }
EXPORT(rp_jit_sev) void rp_jit_sev(void) { cores[0].event = 1; cores[1].event = 1; }
EXPORT(rp_code_inval_count) u32 rp_code_inval_count(void) { return code_inval_count; }
EXPORT(rp_core_ptr) Core *rp_core_ptr(int i) { return &cores[i & 1]; }
EXPORT(rp_layout) u32 rp_layout(int k) {
  switch (k) {
    case 0: return (u32)__builtin_offsetof(Core, r);
    case 1: return (u32)__builtin_offsetof(Core, pc);
    case 2: return (u32)__builtin_offsetof(Core, nz);
    case 3: return (u32)__builtin_offsetof(Core, cf);
    case 4: return (u32)__builtin_offsetof(Core, vf);
    case 5: return (u32)__builtin_offsetof(Core, cycles);
    case 6: return (u32)__builtin_offsetof(Core, limit);
    case 7: return (u32)__builtin_offsetof(Core, check);
    case 8: return (u32)(uintptr_t)sram;
    case 9: return SRAM_SIZE;
    case 10: return (u32)(uintptr_t)flash;
    case 11: return FLASH_SIZE;
    case 12: return (u32)(uintptr_t)code_page;
    case 13: return (u32)__builtin_offsetof(Core, state);
    case 14: return (u32)sizeof(Dec);
    case 15: return CODE_SHIFT;
    default: return 0;
  }
}
EXPORT(rp_test_run) void rp_test_run(u32 n) { run_core(&cores[0], cores[0].cycles + n); }
EXPORT(rp_test_cycles) u32 rp_test_cycles(void) { return (u32)cores[0].cycles; }
EXPORT(rp_test_flush) void rp_test_flush(void) { memset(dsram, 0, sizeof dsram); memset(code_page, 0, sizeof code_page); }
EXPORT(rp_code_inval_hist) u32 *rp_code_inval_hist(void) { return code_inval_hist; }
EXPORT(rp_timer_skew) void rp_timer_skew(u32 us) { timer_skew += us; timer_check(); }
EXPORT(rp_timer_us_lo) u32 rp_timer_us_lo(void) { return (u32)(cycles_to_us(now) + timer_skew); }
