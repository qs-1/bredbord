// Makes src/engine/basic6502.ts: Microsoft's 6502 BASIC, version 1.1, for the 6502 computer in the examples.
//
//   node firmware/basic/build.mjs
//
// m6502.asm is Microsoft's own source, as it is in https://github.com/microsoft/BASIC-M6502 (MIT, see LICENSE). The
// changes below are all that's done to it: where its memory is, how it reads a line from a terminal that doesn't show
// what's typed by itself, and small letters.
import { readFileSync, writeFileSync } from 'node:fs';
import { assemble } from './assemble.mjs';

/** Where the BIOS (src/app/examples/make/basic-bios.ts) has its four ways in. */
const HOOKS = { OUTCH: 0xff00, CQINCH: 0xff03, CZGETL: 0xff06, STOPQ: 0xff09 };
const ROM = 0x8000;
/** Where programs are kept: past the stack and the BIOS's page for what's been typed, up to the end of the RAM. */
const RAM = 0x0400;
const RAM_END = 0x4000;
const octal = (v) => `^O${v.toString(8)}`;

let source = readFileSync(new URL('m6502.asm', import.meta.url), 'latin1').replace(/\r/g, '');
/** Puts `to` where `from` is, which has to be there just the once. */
function change(from, to) {
  if (source.split(from).length !== 2) throw new Error(`Not there once: ${from}`);
  source = source.replace(from, () => to);
}

change(
  'REALIO=4\t',
  `${Object.entries(HOOKS)
    .map(([name, at]) => `${name}=${octal(at)}\n`)
    .join('')}REALIO=5\t`,
);
change('NULCMD==1\t', 'NULCMD==0\t');
// Errors in words: "SYNTAX ERROR", not "SN ERROR".
change('LNGERR==0', 'LNGERR==1');
// A line can be 239 letters long rather than 71, kept in a page of its own, as on the Apple II.
change('\nBUFPAG==0\n', '\nBUFPAG==2\nBUF==512\n');
change('\nBUFLEN==72\t', '\nBUFLEN==240\t');
change('\nSTKEND=511\n', '\nSTKEND=507\n');
change('\nLINLEN==72\t', '\nLINLEN==80\t');
change('ROMLOC= ^O20000\t', `ROMLOC= ${octal(ROM)}\t`);
change('RAMLOC= ^O40000\t', `RAMLOC= ${octal(RAM)}\t`);

// Reading a line. What's typed is sent back, and a backspace rubs out the letter before it on the screen too.
const from = source.indexOf('IFN\tREALIO-3,<\nLINLIN: IFE\tREALIO-2,<');
const to = source.indexOf('INCHR:\t\n');
if (from < 0 || to < from) throw new Error('INLIN has moved');
source =
  source.slice(0, from) +
  `LINLIN: CPXI	0
	BEQ	INLINC
	DEX
	LDAI	8
	JSR	OUTCH
	LDAI	32
	JSR	OUTCH
	LDAI	8
	JSR	OUTCH
	JMP	INLINC
OUTBEL: LDAI	7
	JSR	OUTCH
	JMP	INLINC
BREAKS: JSR	CRDO
	JSR	STKINI
	SEC
	JMP	ENDCON
INLIN:	LDXI	0
INLINC: JSR	INCHR
	CMPI	3
	BEQ	BREAKS
	CMPI	13
	BEQ	FININ1
	CMPI	8
	BEQ	LINLIN
	CMPI	32
	BCC	INLINC
	CMPI	127
	BCS	INLINC
	CPXI	BUFLEN-1
	BCS	OUTBEL
	STA	BUF,X
	INX
	JSR	OUTCH
	JMP	INLINC
FININ1: JMP	FININL>
` +
  source.slice(to);
change('INCHR:\t\n', 'INCHR:\tJSR\tCQINCH\n');

// Ctrl-C stops a running program; other keys wait for it to ask.
change('STOP:\tBCS\tSTOPC', 'ISCNTC: JSR\tSTOPQ\n\tBCC\tISCRTS\n\tCMPI\t3\nSTOP:\tBCS\tSTOPC');

// Commands can be typed in small letters: what isn't in quotes becomes capitals before it's looked at.
change(
  'CRUNCH: LDX\tTXTPTR',
  `CRUNCH: LDX	TXTPTR
	LDYI	0
FOLD:	LDA	BUFOFS,X
	BEQ	FOLDED
	CMPI	34
	BNE	FOLD1
	PHA
	TYA
	EORI	1
	TAY
	PLA
FOLD1:	CPYI	0
	BNE	FOLD2
	CMPI	97
	BCC	FOLD2
	CMPI	123
	BCS	FOLD2
	SBCI	31
	STA	BUFOFS,X
FOLD2:	INX
	BNE	FOLD
FOLDED: LDX	TXTPTR`,
);

// It knows how much memory it has and how wide the screen is, so it doesn't ask.
change(
  '\tLDWDI\tMEMORY\n\tJSR\tSTROUT\n\tJSR\tQINLIN\t\t;GET A LINE OF INPUT.\n\tSTXY\tTXTPTR\t\t;READ THIS !\n\tJSR\tCHRGET\t\t;GET THE FIRST CHARACTER.\n',
  `\tLDWDI\t${octal(RAM_END)}\n\tSTWD\tLINNUM\n\tJMP\tUSEDEC\n`,
);
change('\tLDWDI\tTTYWID\n\tJSR\tSTROUT\n\tJSR\tQINLIN', '\tJMP\tASKAGN\n\tJSR\tQINLIN');
change('<DT"STM BASIC V1.1">', '<DT"6502 BASIC V1.1">');

const { memory, symbols } = assemble(source);
const end = memory.length;
const image = Uint8Array.from({ length: end - ROM }, (_, i) => memory[ROM + i] ?? 0);
console.log(`BASIC: ${image.length} bytes, $${ROM.toString(16)}-$${(end - 1).toString(16)}`);
console.log(`Starts at $${symbols.get('INIT').toString(16)}`);
if (process.argv.includes('--symbols')) console.log([...symbols].map(([n, v]) => `${n}=${v.toString(16)}`).join(' '));
writeFileSync(
  new URL('../../src/engine/basic6502.ts', import.meta.url),
  `// Made by firmware/basic/build.mjs from Microsoft's source. Don't edit.
/** Microsoft's 6502 BASIC, version 1.1, for a ROM at $${ROM.toString(16).toUpperCase()}. Copyright (c) Microsoft Corporation, MIT licence. */
export const BASIC = {
  at: 0x${ROM.toString(16)},
  size: ${image.length},
  /** Where to jump to start it. */
  start: 0x${symbols.get('INIT').toString(16)},
  /**
   * What it calls, all keeping X and Y: send the letter in A (kept too); wait for a key and give it in A; give the key
   * waiting in A, or 0; carry set, and 3 in A, if Ctrl-C has been pressed.
   */
  hooks: { send: 0x${HOOKS.OUTCH.toString(16)}, receive: 0x${HOOKS.CQINCH.toString(16)}, get: 0x${HOOKS.CZGETL.toString(16)}, stop: 0x${HOOKS.STOPQ.toString(16)} },
  data: '${Buffer.from(image).toString('base64')}',
};
`,
);
