import { DoubleSide, MeshBasicMaterial, type Mesh, type MeshStandardMaterial } from 'three';
import type { WeatherUniforms } from './weather-state';

/** The lake has two static meshes. Both use the existing day and weather
 * uniforms, so neither runs a wave clock, samples lights or casts shadows. */
export function setReservoirBackdropMaterial(
  mesh: Mesh,
  weather: WeatherUniforms,
  dawn: {value:number},
  dusk: {value:number},
) {
  const baked = mesh.material as MeshStandardMaterial;
  const material = new MeshBasicMaterial({
    name: mesh.name,
    vertexColors: mesh.geometry.hasAttribute('color'),
    map: baked.map,
    alphaTest: baked.map ? .33 : 0,
    side: DoubleSide,
  });
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, {
      horizonDawn: dawn, horizonDusk: dusk, horizonNight: weather.night, horizonRain: weather.rain,
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform float horizonDawn, horizonDusk, horizonNight, horizonRain;
        varying vec3 horizonLight;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec3 daylight=mix(vec3(1.),vec3(.78,.72,.63),horizonDawn);
        daylight=mix(daylight,vec3(.78,.55,.38),horizonDusk);
        daylight=mix(daylight,vec3(.51,.61,.67),horizonRain*.86);
        horizonLight=mix(daylight,vec3(.033,.061,.11),horizonNight);`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 horizonLight;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= horizonLight;');
  };
  material.customProgramCacheKey = ()=>'reservoir-backdrop';
  mesh.material=material;
  baked.dispose();
}
