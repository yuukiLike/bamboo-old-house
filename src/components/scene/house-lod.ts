import * as T from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import metadata from './generated/house-lod.json';
import { createInteriorDetails } from './interior-details';
import modelAssets from './model-assets.json';
import { modelUrls } from './model-transport';

// The opening desktop walk camera is 23.44 m away after FOV correction.
const balancedDistance=23;

export async function decodeHouseLod(bytes:Uint8Array){
 if(bytes.length!==metadata.bytes)throw new Error('HOUSE_LOD_ASSET_MISMATCH');
 await MeshoptDecoder.ready;
 const indices=new Map<string,T.BufferAttribute>();
 for(const entry of metadata.entries){
  const array=new Uint32Array(entry.count);
  MeshoptDecoder.decodeIndexBuffer(new Uint8Array(array.buffer),entry.count,4,bytes.subarray(entry.offset,entry.offset+entry.bytes));
  if(array.some(index=>index>=entry.sourceVertices))throw new Error('HOUSE_LOD_INDEX_INVALID');
  indices.set(`${entry.level}:${entry.name}`,new T.BufferAttribute(array,1));
 }
 return indices;
}

export async function loadHouseLod(signal:AbortSignal){
 signal.throwIfAborted();
 const response=await fetch(modelUrls('/models/'+modelAssets.lodName,metadata.hash)[0],{signal,priority:'low'});
 if(!response.ok)throw new Error(`HOUSE_LOD_HTTP_${response.status}`);
 const bytes=await response.arrayBuffer();
 signal.throwIfAborted();
 const indices=await decodeHouseLod(new Uint8Array(bytes));
 signal.throwIfAborted();
 return indices;
}

export function createHouseLod(house:T.Group){
 const root=new T.LOD(),decisionCamera=new T.PerspectiveCamera();
 root.name='House_distance_detail';root.autoUpdate=false;
 // Distant views can already omit furnishings while the optional indices load.
 // Clone after weather/material setup to share the original surfaces and hooks.
 const addDistant=(level:string,distance:number)=>{
  const far=house.clone(true);far.name=`House_distant_${level}`;
  createInteriorDetails(far).setHidden(true);
  far.visible=false;root.addLevel(far,distance,.2);
  return far;
 };
 const balancedHouse=addDistant('balanced',balancedDistance),leanHouse=addDistant('lean',Infinity);
 root.addLevel(house,0);
 return {
  root,
  get distant(){return root.getCurrentLevel()>0;},
  applyIndices(indices:ReadonlyMap<string,T.BufferAttribute>){
   for(const entry of metadata.entries){
    const far=entry.level==='lean'?leanHouse:balancedHouse;
    const object=far.getObjectByName(entry.name),index=indices.get(`${entry.level}:${entry.name}`);
    if(!(object instanceof T.Mesh)||!index)continue;
    const source:T.BufferGeometry=object.geometry;
    // Rain can change the topology of a surface before LOD setup.
    if(source.groups.length||source.attributes.position.count!==entry.sourceVertices||source.index?.count!==entry.sourceIndices)continue;
    const geometry=new T.BufferGeometry();
    for(const [name,attribute] of Object.entries(source.attributes))geometry.setAttribute(name,attribute);
    geometry.setIndex(index);geometry.boundingBox=source.boundingBox;geometry.boundingSphere=source.boundingSphere;
    object.geometry=geometry;
   }
  },
  update(camera:T.PerspectiveCamera,enabled:boolean,lean=false){
   const previous=root.getCurrentLevel();
   root.levels[1].distance=lean?16:balancedDistance;
   root.levels[2].distance=lean?24:Infinity;
   camera.updateWorldMatrix(true,false);root.updateWorldMatrix(true,false);
   decisionCamera.matrixWorld.copy(camera.matrixWorld);
   // Zooming in restores detail at the same distance without changing the
   // visible camera. Three's native hysteresis stabilizes distance crossings.
   decisionCamera.zoom=enabled?Math.tan(T.MathUtils.degToRad(60/2))/Math.tan(T.MathUtils.degToRad(camera.getEffectiveFOV()/2)):Infinity;
   root.update(decisionCamera);
   return previous!==root.getCurrentLevel();
  },
 };
}
