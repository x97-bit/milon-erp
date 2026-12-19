import {Loader} from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';

// Decode trusted, bundled GLB data without blob workers, remote decoders or CSP changes.
export class PackedModel extends Loader {
  load(payload, done, progress, fail) {
    const bytes=Uint8Array.from(atob(payload), x => x.charCodeAt(0));
    const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    new Response(stream).arrayBuffer().then(data=>new GLTFLoader().parseAsync(data,'')).then(done,fail);
  }
}
