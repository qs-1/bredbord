import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { wearing } from '../src/view/warm';

it('has nothing to say about an empty desk', () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const material = new THREE.MeshDepthMaterial();
  expect(wearing(new THREE.Scene(), material).children).toHaveLength(0);
  const scene = new THREE.Scene();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  mesh.castShadow = true;
  scene.add(mesh, mesh.clone());
  expect(wearing(scene, material).children).toHaveLength(1);
  expect(error).not.toHaveBeenCalled();
  error.mockRestore();
});
