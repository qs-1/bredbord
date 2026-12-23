import { describe, expect, it } from 'vitest';
import { ARDUINO } from '../src/code/arduino/arduino';
import { EXAMPLES } from '../src/code/arduino/examples';
import { toCpp } from '../src/code/arduino/sketch';

describe('a sketch made into C++', () => {
  const sketch = `#include <Servo.h>
struct P { int x; };
int n = 3;

void setup() {
  add(1);
}
static int add(int a, P *b = nullptr) {
  return a;
}
int *ptr(byte v[]) { return 0; }
int P2::go(int z) { return 1; }
ISR(TIMER1_OVF_vect) { n++; }
void loop() {}
`;
  const cpp = toCpp(sketch);

  it('declares the functions first, after what they need', () => {
    const added = cpp.split('#line 1 "added"\n')[1].split('\n#line')[0].split('\n');
    expect(added).toEqual(['void setup();', 'static int add(int a, P *b );', 'int *ptr(byte v[]);', 'void loop();']);
    expect(cpp.indexOf('struct P')).toBeLessThan(cpp.indexOf('"added"'));
  });

  it('keeps every line’s number', () => {
    const found: string[] = [];
    let file = '';
    let line = 0;
    for (const text of cpp.split('\n')) {
      const mark = /^#line (\d+) "(.*)"/.exec(text);
      if (mark) [line, file] = [Number(mark[1]), mark[2]];
      else {
        if (file === 'sketch.ino' && text) found[line] = text;
        line++;
      }
    }
    sketch.split('\n').forEach((text, i) => text && expect(found[i + 1]).toBe(text));
  });

  it('copes with code that’s half typed', () => {
    for (const text of ['', 'void', 'void setup() {', 'int x( {', EXAMPLES[0].source.slice(0, 40)])
      expect(toCpp(text)).toContain(text);
  });

  it('leaves a class’s functions in it, also after a }; that needn’t be there', () => {
    for (const kind of ['class', 'struct']) {
      const cpp = toCpp(`${kind} A {\n  A() {\n  };\n  int g() {\n    return 1;\n  }\n};\nvoid loop() {\n}\n`);
      expect(cpp.split('#line 1 "added"\n')[1].split('\n#line')[0]).toBe('void loop();');
    }
  });

  it('finds the functions after an #endif in a file with Windows line endings', () => {
    const text = '#ifndef A\n#define A 1\n#endif\n\nvoid loop() {\n  blink();\n}\nvoid blink() {\n}\n';
    expect(toCpp(text)).toContain('void blink();');
    expect(toCpp(text.replace(/\n/g, '\r\n'))).toBe(toCpp(text));
  });
});

describe('Arduino in the editor', () => {
  it('leaves code that’s laid out already alone', () => {
    for (const { title, source } of EXAMPLES) expect(ARDUINO.format!(source), title).toBe(source);
  });

  it('moves lines in by their brackets, and changes nothing else', () => {
    const messy = `void loop() {
      if (a) {
b();  // }
   switch (x) {
  case 1:
c("{");
      break;
 default:
d();
}
}
    else
 e();
   f(1,
2);
/* {
   as it was */
#define X 1
}`;
    expect(ARDUINO.format!(messy)).toBe(`void loop() {
  if (a) {
    b();  // }
    switch (x) {
      case 1:
        c("{");
        break;
      default:
        d();
    }
  }
  else
    e();
  f(1,
    2);
  /* {
   as it was */
#define X 1
}`);
  });

  const labels = (before: string, source = before): string[] =>
    ARDUINO.suggest(before, () => source)?.options.map((o) => o.label) ?? [];
  it('suggests functions, the sketch’s own names, and what follows a dot', () => {
    expect(labels('  digitalW')).toContain('digitalWrite');
    expect(labels('  cou', 'int counter;\ncou')).toContain('counter');
    expect(labels('  Serial.')).toContain('println');
    expect(labels('  lcd.se', 'LiquidCrystal lcd(1, 2);')).toContain('setCursor');
    expect(labels('  Serial.')).not.toContain('');
    expect(labels('#include <S')).toContain('Servo.h');
  });
  it('suggests what a library brings, and which of two libraries a name is from', () => {
    const clock = '#include <RTClib.h>\nRTC_DS3231 rtc;\nDateTime now = rtc.now();';
    expect(labels('RTC', clock)).toContain('RTC_DS3231');
    expect(labels('RTC', 'int x;')).not.toContain('RTC_DS3231');
    expect(labels('  rtc.', clock)).toContain('lostPower');
    expect(labels('  now.', clock)).toContain('dayOfTheWeek');
    expect(labels('  g.', 'sensors_event_t a, g, temp;')).toContain('gyro');
    expect(labels('  mpu.', '#include <MPU6050_light.h>\nMPU6050 mpu(Wire);')).toContain('getAngleX');
    expect(labels('  mpu.', '#include <MPU6050.h>\nMPU6050 mpu;')).toContain('getMotion6');
  });
  it('suggests nothing in text and comments', () => {
    for (const before of ['// dig', 'print("dig', '/* dig', 'int x = 12']) expect(labels(before)).toEqual([]);
  });
});
