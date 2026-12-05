import type { MeshStandardMaterial } from 'three';

// The detail batch keeps world coordinates, so the same growth rings continue
// through a rail or stile while sawn ends expose the rings in cross section.
const grainNoise = /* glsl */ `
  float detailHash(vec3 k) {
    k = fract(k*.1031);
    k += dot(k,k.yzx+33.33);
    return fract((k.x+k.y)*k.z);
  }
  float detailNoise(vec3 p) {
    vec3 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
    return mix(mix(mix(detailHash(i),detailHash(i+vec3(1,0,0)),f.x),
                   mix(detailHash(i+vec3(0,1,0)),detailHash(i+vec3(1,1,0)),f.x),f.y),
               mix(mix(detailHash(i+vec3(0,0,1)),detailHash(i+vec3(1,0,1)),f.x),
                   mix(detailHash(i+vec3(0,1,1)),detailHash(i+vec3(1)),f.x),f.y),f.z);
  }
`;

export function finishHouseDetailMaterial(material:MeshStandardMaterial) {
  const kind=material.userData.houseFinish;
  if(!kind)return;
  const wood=kind==='upright'||kind==='rail'||kind==='end';
  const tint=wood ? /* glsl */ `
    vec3 fibre=${kind==='upright'?'detailPosition.xzy':kind==='rail'?'detailPosition.yzx':'detailPosition.xyz'};
    float drift=detailNoise(fibre*vec3(5.,6.,2.2))*.018;
    vec2 across=fibre.xy+vec2(drift,.4*drift)-vec2(.09,.16);
    float phase=length(across)*1420.;
    float rings=.5+.5*cos(phase)*(1.-smoothstep(.55,2.8,fwidth(phase)));
    float streak=detailNoise(vec3(across*vec2(155.,72.),fibre.z*2.9));
    float pore=detailNoise(vec3(across*330.,fibre.z*14.));
    diffuseColor.rgb *= .58+.39*rings+.41*streak+.16*pore;
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.25,.194,.138),smoothstep(.56,.91,streak)*.36);
  ` : kind==='iron' ? /* glsl */ `
    float patina=detailNoise(detailPosition*42.)*.72+detailNoise(detailPosition*191.)*.28;
    diffuseColor.rgb=mix(diffuseColor.rgb*.66,vec3(.20,.078,.037),smoothstep(.48,.74,patina));
  ` : /* glsl */ `
    float grain=detailNoise(detailPosition*125.);
    float mottling=detailNoise(detailPosition*19.);
    diffuseColor.rgb*=.48+.70*mottling+.40*grain;
  `;
  const previous=material.onBeforeCompile.bind(material);
  const key=material.customProgramCacheKey();
  material.onBeforeCompile=(shader,renderer)=>{
    previous(shader,renderer);
    shader.vertexShader=shader.vertexShader
      .replace('#include <common>','#include <common>\nvarying vec3 detailPosition;')
      .replace('#include <begin_vertex>','#include <begin_vertex>\ndetailPosition=position;');
    shader.fragmentShader=shader.fragmentShader
      .replace('#include <common>','#include <common>\nvarying vec3 detailPosition;\n'+grainNoise)
      .replace('#include <color_fragment>','#include <color_fragment>\n'+tint);
  };
  material.customProgramCacheKey=()=>key+'|house-finish-'+kind;
}
