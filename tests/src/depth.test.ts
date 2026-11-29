// Guards the z-fighting fixes. These settings were tuned by measurement (see docs/NOTES.md);
// if someone "simplifies" them away, the flicker comes back.
import { describe, expect, test } from 'vitest';
import { IconLayer, PathLayer, ScatterplotLayer, TextLayer } from '@deck.gl/layers';
import { FLAT_PARAMS, stackFlat } from '../../src/depth';

const scatter = (id: string, extra = {}) => new ScatterplotLayer({ id, data: [], ...extra });

describe('stackFlat', () => {
  test('surface layers do not write depth and get a negative (toward-camera) depth bias', () => {
    const [l] = stackFlat([scatter('fires') as any]);
    expect(l.props.parameters.depthWriteEnabled).toBe(false);
    expect(l.props.parameters.depthBias).toBeLessThan(0);
    expect(l.props.parameters.depthBiasSlopeScale).toBeLessThan(0);
  });

  test('screen-sized circles become billboards (flat quads slice into the curved globe)', () => {
    const [l] = stackFlat([scatter('quakes') as any]);
    expect(l.props.billboard).toBe(true);
  });

  test('icons, paths and text get depth params but keep their own billboard setting', () => {
    const out = stackFlat([
      new IconLayer({ id: 'volcanoes', data: [] }) as any,
      new PathLayer({ id: 'eonet-tracks', data: [] }) as any,
      new TextLayer({ id: 'planet-labels', data: [] }) as any,
    ]);
    for (const l of out) expect(l.props.parameters).toMatchObject(FLAT_PARAMS);
    expect(out[1].props.billboard).not.toBe(true); // only circles are switched to billboards
  });

  test('satellites (really at altitude) keep normal depth; their trails are flattened', () => {
    const sat = scatter('sat-visual');
    const [a, b, c] = stackFlat([sat as any, scatter('sat-visual-track') as any, scatter('sat-trails') as any]);
    expect(a).toBe(sat);
    expect(b.props.parameters?.depthWriteEnabled).toBeUndefined();
    expect(c.props.parameters.depthWriteEnabled).toBe(false);
  });

  test('existing per-layer parameters are preserved', () => {
    const [l] = stackFlat([scatter('x', { parameters: { blend: true } }) as any]);
    expect(l.props.parameters.blend).toBe(true);
  });

  test('layer type is detected by deck’s static layerName, which survives minification', () => {
    expect((ScatterplotLayer as any).layerName).toBe('ScatterplotLayer');
  });
});
