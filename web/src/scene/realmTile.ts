import * as THREE from "three";
import type { RealmId } from "./arena";

export function realmTile(id: RealmId, dark: boolean) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 256;
  const c = canvas.getContext("2d")!;
  let seed = dark ? 201 : 895;
  const rand = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const steel = id === "machine";
  const pixels = c.createImageData(256, 256);
  for (let y = 0; y < 256; y++) {
    const grain = steel ? rand() * 18 : 0;
    for (let x = 0; x < 256; x++) {
      const i = (y * 256 + x) * 4;
      const v = 249 - grain - rand() * 21 - (steel ? 0 : 6 * Math.sin(x/17 + 2*Math.cos(y/9)));
      pixels.data.set([v,v,v,255],i);
    }
  }
  c.putImageData(pixels,0,0);
  c.translate(128,128);
  for (let i=0;i<4;i++) {
    c.rotate(Math.PI/2);
    if (steel) {
      c.fillStyle = "#30282770";
      c.fillRect(-110,-116,220,3);
      c.fillStyle = "#fff";
      c.fillRect(-110,-113,220,1);
      c.fillStyle = "#36312c";
      c.beginPath(); c.arc(-99,-99,7,0,Math.PI*2); c.fill();
      c.fillStyle = "#afa49a";
      c.beginPath(); c.arc(-98,-98,4,0,Math.PI*2); c.fill();
      c.transform(1,0,-0.55,1,-57,0);
      for(let j=-3;j<=3;j++){
        c.fillStyle = j%2 ? "#e99d35" : "#45372c";
        c.fillRect(j*10,-110,10,7);
      }
      c.transform(1,0,0.55,1,57,0);
    } else if (id === "arcane") {
      c.strokeStyle = dark ? "#ffcc76" : "#b58e56";
      c.lineWidth = 3;
      c.stroke(new Path2D("M-110 -73 V-110 H-73 L-110 -73 M-102 -102 L-80 -80 M-68 -110 H-14 L0 -96 L14 -110 H68 M-9 -110 L0 -119 L9 -110 L0 -101 Z"));
      c.lineWidth = 1;
      c.beginPath(); c.arc(0,0,89,0,Math.PI/2); c.stroke();
    } else {
      for(let k=0;k<320;k++) {
        c.fillStyle = rand()<0.5 ? "#3e503244" : "#65743865";
        c.fillRect(rand()*256-128,-124+rand()**4*23,rand()*8,rand()*7);
      }
      c.strokeStyle = "#1e292858";
      c.beginPath(); c.moveTo(-64,-125);
      for(let k=1;k<16;k++) c.lineTo(-64+rand()*13+k*3,-125+k*5);
      c.stroke();
    }
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}
