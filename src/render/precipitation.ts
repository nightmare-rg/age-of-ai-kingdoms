// Rain and snow: one draw call of small quads that the vertex shader moves through a box around the view.

import * as THREE from 'three';
import type { FogUniforms } from './batches';
import type { Sky } from './weather';

const MAX = 5000;

export class Precipitation {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private u: Record<string, THREE.IUniform>;

  constructor(fog: FogUniforms) {
    const corner = new Float32Array(MAX * 12), seed = new Float32Array(MAX * 12), index = new Uint16Array(MAX * 6);
    for (let i = 0; i < MAX; i++) {
      const s = [Math.random(), Math.random(), Math.random()];
      for (let k = 0; k < 4; k++) {
        corner.set([k & 1 ? 1 : -1, k & 2 ? 1 : -1, 0], (i * 4 + k) * 3);
        seed.set(s, (i * 4 + k) * 3);
      }
      index.set([0, 1, 2, 2, 1, 3].map((v) => i * 4 + v), i * 6);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(corner, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 3));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    this.u = {
      fogMap: fog.fogMap, fogSize: fog.fogSize, time: { value: 0 }, box: { value: 32 }, centre: { value: new THREE.Vector3() },
      pixel: { value: 0.03 }, flake: { value: 0 }, tint: { value: new THREE.Color() }, alpha: { value: 0 },
    };
    this.mesh = new THREE.Mesh(geo, new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: `
        attribute vec3 aSeed;
        uniform sampler2D fogMap;
        uniform float fogSize, time, box, pixel, flake;
        uniform vec3 centre;
        varying vec2 vCorner;
        void main() {
          vCorner = position.xy;
          vec3 size = vec3(box, box * 0.5, box);
          vec3 fall = mix(vec3(2.2, -17.0, 1.2), vec3(0.5, -1.5, 0.3), flake) * (0.85 + 0.3 * aSeed.x);
          vec3 p = (fract(aSeed + (fall * time - centre) / size) - 0.5) * size + centre;
          p.xz += flake * 0.25 * sin(time * vec2(1.1, 0.9) + aSeed.xy * 40.0);
          vec3 look = normalize(cameraPosition - p);
          vec3 along = mix(normalize(fall), vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]), flake);
          vec3 across = normalize(cross(along, look));
          float big = 0.7 + 0.6 * aSeed.z;
          p += across * position.x * pixel * mix(0.9, 2.6 * big, flake) + along * position.y * pixel * mix(13.0 * big, 2.6 * big, flake);
          gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
          // nothing falls over ground nobody has seen yet
          vec2 at = p.xz / fogSize;
          if (at.x < 0.0 || at.y < 0.0 || at.x > 1.0 || at.y > 1.0 || texture2D(fogMap, at).r == 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        }`,
      fragmentShader: `
        uniform float flake, alpha;
        uniform vec3 tint;
        varying vec2 vCorner;
        void main() {
          float a = mix((1.0 - abs(vCorner.x)) * (1.0 - vCorner.y * vCorner.y), 1.0 - smoothstep(0.35, 1.0, length(vCorner)), flake);
          gl_FragColor = vec4(tint, a * alpha);
        }`,
    }));
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.mesh.visible = false;
  }

  /** zoom: world units from the top to the bottom of the picture; amount: quads on high, fewer on weaker devices. */
  update(sky: Sky, time: number, x: number, y: number, z: number, zoom: number, aspect: number, height: number, share: number) {
    const strength = Math.max(sky.rain, sky.snow);
    this.mesh.visible = strength > 0.02;
    if (!this.mesh.visible) return;
    // the box only grows in steps, otherwise zooming would shuffle the drops
    const need = zoom * Math.max(1, aspect) * 1.5, box = 2 ** Math.ceil(Math.log2(need));
    const u = this.u, dark = 1 - 0.2 * sky.night;
    u.time.value = time; u.box.value = box;
    u.centre.value.set(x, y + box * 0.2, z);
    u.pixel.value = zoom / height;
    u.flake.value = sky.snow > sky.rain ? 1 : 0;
    u.alpha.value = sky.snow > sky.rain ? 0.9 : 0.6;
    u.tint.value.setRGB(0.86 * dark, 0.91 * dark, dark);
    this.mesh.geometry.setDrawRange(0, 6 * Math.round(MAX * share * strength * Math.min(1, (box / need) ** 2 / 4)));
  }

  dispose() { this.mesh.geometry.dispose(); this.mesh.material.dispose(); }
}
