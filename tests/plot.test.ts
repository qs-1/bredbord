// The numbers a program prints, taken off its lines for the serial monitor's graph.

import { describe, expect, it } from 'vitest';
import { numbersIn, plotOf, ticksOf } from '../src/code/plot';

const read = (line: string): string | null =>
  numbersIn(line)
    ?.map(({ name, value }) => `${name}=${value}`)
    .join(' ') ?? null;

describe('numbers printed on a line', () => {
  it('are read however people print them', () => {
    expect(read('23.5')).toBe('=23.5');
    expect(read('-4')).toBe('=-4');
    expect(read('1.5e-3')).toBe('=0.0015');
    expect(read('512 40\t7')).toBe('=512 =40 =7');
    expect(read('Light: 512')).toBe('Light=512');
    expect(read('A0=523')).toBe('A0=523');
    expect(read('Sensor value 523')).toBe('Sensor value=523');
    expect(read('Distance: 23 cm')).toBe('Distance=23');
    expect(read('Temp: 23.50 °C  Humidity: 40.00 %')).toBe('Temp=23.5 Humidity=40');
    expect(read('Temp:23.50,Hum:40')).toBe('Temp=23.5 Hum=40');
    expect(read('x = 1, y = -2, z = .5')).toBe('x=1 y=-2 z=0.5');
    expect(read('Temp 23 Hum 40')).toBe('Temp=23 Hum=40');
    expect(read('5cm 10cm')).toBe('=5 =10');
    expect(read('5 cm 10 cm')).toBe('=5 =10');
    expect(read('(23.5, 40.1)')).toBe('=23.5 =40.1');
  });

  it('aren’t made up from a line that says something else', () => {
    for (const line of [
      'Ready',
      '12:30:45',
      'Time: 12:30:45',
      '2026-12-23',
      'Connecting to 192.168.1.1',
      'I found a new sensor at address 0x3C',
      'Traceback (most recent call last):',
      '  File "main.py", line 5, in <module>',
      'MicroPython v1.24.1 on 2024-11-29; Raspberry Pi Pico with RP2040',
      'Ratio: 1:2',
      '--- 5 ---',
    ])
      expect(read(line), line).toBeNull();
  });
});

describe('what’s graphed', () => {
  it('follows each name, one to a line or several', () => {
    const { series, lines } = plotOf('Ready\nTemp: 20\nHum: 40\nTemp: 21\nHum: 41\nTemp: 2');
    expect(lines).toBe(4);
    expect(series).toEqual([
      { name: 'Temp', at: [0, 2], value: [20, 21] },
      { name: 'Hum', at: [1, 3], value: [40, 41] },
    ]);
  });

  it('names columns by the line over them', () => {
    const named = plotOf('time,temp\n1,20\n2,21\n').series.map((s) => s.name);
    expect(named).toEqual(['time', 'temp']);
    expect(plotOf('1,20\n2,21\n').series.map((s) => s.name)).toEqual(['Value 1', 'Value 2']);
    expect(plotOf('5\n6\n').series.map((s) => s.name)).toEqual(['']);
  });

  it('leaves out the line still being printed, what’s left of one that was cut, and a number in passing', () => {
    expect(plotOf('5\n6\n7').series[0].value).toEqual([5, 6]);
    expect(plotOf('5\n16\n17\n', true).series[0].value).toEqual([16, 17]);
    expect(plotOf('Found 3 devices\n5\n6\n').series.map((s) => s.name)).toEqual(['']);
    expect(plotOf('\r\n\r\n').series).toEqual([]);
  });

  it('is ruled in round numbers, even where nothing moves', () => {
    expect(ticksOf(0, 1023, 4)).toEqual([0, 500, 1000, 1500]);
    expect(ticksOf(20.1, 23.9, 4)).toEqual([20, 21, 22, 23, 24]);
    expect(ticksOf(-1, 3, 4)).toEqual([-1, 0, 1, 2, 3]);
    expect(ticksOf(0.1, 0.3, 4)).toEqual([0.1, 0.15, 0.2, 0.25, 0.3]);
    const flat = ticksOf(5, 5, 4);
    expect(flat[0]).toBeLessThan(5);
    expect(flat.at(-1)).toBeGreaterThan(5);
    expect(ticksOf(0, 0, 4).length).toBeGreaterThan(2);
  });
});
