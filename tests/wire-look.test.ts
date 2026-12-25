import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { distancesAlong, ribbon, tube } from '../src/view/geometry';
import { WireLook } from '../src/view/wire-look';

const line = [
  [0, 0, 0],
  [3, 0, 0],
  [3, 0, 4],
].map(([x, y, z]) => new THREE.Vector3(x, y, z));

/** What the shader reads for each wire. */
const dots = (look: WireLook): Float32Array =>
  (look as unknown as { picture: { value: THREE.DataTexture } }).picture.value.image.data as unknown as Float32Array;

describe('wires with their electricity showing', () => {
  it('know at every corner how far along the wire it is, caps and all', () => {
    const round = tube(line, 0.5, 8);
    const along = distancesAlong(line, round.attributes.position.count, 8);
    expect(along).toHaveLength(3 * 8 + 2 * 9);
    const at = round.attributes.position;
    // Its ends are flat, so a corner of the first cap is where the wire starts and of the last where it stops.
    for (let i = 24; i < 42; i++) expect(along[i]).toBeCloseTo(at.getZ(i) > 2 ? 7 : 0, 6);
    expect([along[0], along[8], along[16]]).toEqual([0, 3, 7]);
    const flat = ribbon(line);
    expect([...distancesAlong(line, flat.attributes.position.count, 2)]).toEqual([0, 0, 3, 3, 7, 7]);
  });

  it.each([true, false])('are drawn by a shader that reads their colour and marks (ribbon: %s)', (flat) => {
    const material = new WireLook().material(flat);
    const { vertexShader, fragmentShader } = THREE.ShaderLib.physical;
    const shader = {
      uniforms: {},
      vertexShader,
      fragmentShader,
    } as unknown as THREE.WebGLProgramParametersWithUniforms;
    material.onBeforeCompile(shader, null as unknown as THREE.WebGLRenderer);
    // Each is put in at a place three.js has to go on having.
    expect(shader.vertexShader.split('vWireAt = aWire.y;')).toHaveLength(2);
    expect(shader.vertexShader.split('attribute vec2 aWire;')).toHaveLength(2);
    expect(shader.fragmentShader.split('diffuseColor.rgb = wireColor;')).toHaveLength(2);
    expect(shader.fragmentShader.indexOf('diffuseColor.rgb = wireColor;')).toBeLessThan(
      shader.fragmentShader.indexOf('#include <lights_physical_fragment>'),
    );
    expect(shader.fragmentShader.indexOf('#include <normal_fragment_begin>')).toBeLessThan(
      shader.fragmentShader.indexOf('diffuseColor.rgb = wireColor;'),
    );
    expect(shader.uniforms.uWireLook.value).toBeInstanceOf(THREE.DataTexture);
  });

  it('keep their looks when others come and go, however many', () => {
    const look = new WireLook();
    const green = new THREE.Color(0, 1, 0);
    look.place(['a', 'b']);
    expect(look.paint('b', green, 8)).toBe(true);
    expect(look.paint('b', green, 8)).toBe(false);
    look.place(['b', ...Array.from({ length: 300 }, (_, i) => `w${i}`)]);
    expect([...dots(look).slice(0, 4)]).toEqual([0, 1, 0, 1]);
    expect(dots(look)).toHaveLength(4 * 128 * 3);
    // The picture that's sent is the one the shader reads.
    expect(look.material(false).userData.sent).toBe((look as unknown as { picture: { value: unknown } }).picture.value);
  });

  it('have their marks go on by as much as they’re told, never so far they seem to go back, and turn where they are', () => {
    const look = new WireLook();
    look.place(['a']);
    expect(look.move(1)).toBe(false);
    look.paint('a', null, 10);
    expect(look.move(0.1)).toBe(true);
    expect(dots(look)[3]).toBeCloseTo(2, 5);
    look.move(10);
    expect(dots(look)[3]).toBeCloseTo(2 + 2.4, 5);
    // Going the other way from there: as far on as it was from the next one, and less than 0.
    look.paint('a', null, -10);
    expect(dots(look)[3]).toBeCloseTo(-(1 + 6 - 3.4), 5);
    look.paint('a', null, 0);
    expect(dots(look)[3]).toBe(0);
  });
});
