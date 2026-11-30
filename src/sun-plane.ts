import { BitmapLayer } from '@deck.gl/layers';

/**
 * A BitmapLayer drawn on a caller-supplied mesh (see sunPlaneMesh) instead of a lon/lat
 * rectangle, so the image can be a flat sheet anywhere in 3D. Change `bounds` (any new array) to
 * make it pick up a new mesh.
 */
export class MeshBitmapLayer extends BitmapLayer<{ mesh: { vertexCount: number; positions: Float64Array; indices: Uint32Array; texCoords: Float32Array } }> {
  static layerName = 'MeshBitmapLayer';
  _createMesh() { return (this.props as any).mesh; }
}
