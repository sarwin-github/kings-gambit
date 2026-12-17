import * as THREE from "three";

/** Smooth irregular fieldstone with wide fractured faces and darker hollows. */
export function fieldstone(radius: number, segments = 12): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1, segments, Math.ceil(segments * 0.7));
  const vertices = geo.getAttribute("position");
  const shades = [];
  const round = (x: number) => Math.sign(x) * Math.pow(Math.abs(x), 0.76);
  for (let i = 0; i < vertices.count; i++) {
    const x = vertices.getX(i), y = vertices.getY(i), z = vertices.getZ(i);
    const offset = 0.13 * Math.sin(4*x + 3*z - 2*y) + 0.074 * Math.cos(7*y + 5*z + x) +
      0.046 * Math.sin(11*z - 4*x + y);
    const scale = radius * (1 + offset);
    vertices.setXYZ(i, round(x) * scale, round(y) * scale * 0.83, round(z) * scale);
    const tone = 0.8 + offset + y * 0.18;
    shades.push(tone, tone * 0.98, tone * 0.93);
  }
  geo.setAttribute("color", new THREE.Float32BufferAttribute(shades, 3));
  geo.computeVertexNormals();
  return geo;
}

/** A single turned stone profile per column, including the base and capitals. */
export function carvedColumn(): THREE.LatheGeometry {
  const profile = [
    [0.94,-5],[0.94,-4.66],[0.87,-4.61],[0.87,-4.48],[0.76,-4.4],
    [0.78,-4.31],[0.82,-4.26],[0.82,-4.17],[0.69,-4.1],[0.69,-4.04],
    [0.74,-4.01],[0.74,-3.91],[0.69,-3.87],[0.67,-2],[0.63,1],
    [0.58,4.1],[0.67,4.15],[0.67,4.24],[0.63,4.28],[0.72,4.55],
    [0.88,4.72],[0.88,4.84],[0.95,4.9],[0.95,5],
  ];
  const geo = new THREE.LatheGeometry(profile.map(([r,y])=>new THREE.Vector2(r,y)),48);
  const pos = geo.getAttribute("position");
  const uv = geo.getAttribute("uv");
  for (let i=0; i<pos.count; i++) {
    const y = pos.getY(i);
    const flute = y >= -3.87 && y <= 4.1 ? Math.pow(Math.sin(uv.getX(i)*Math.PI*12),2)*0.075 : 0;
    pos.setX(i,pos.getX(i)*(1-flute));
    pos.setZ(i,pos.getZ(i)*(1-flute));
    uv.setY(i, (y+5)*0.25);
  }
  geo.computeVertexNormals();
  return geo;
}
