// Builds src/legends.gen.ts: color ramps for raster layers whose colors come from someone else's
// palette (NASA GIBS colormaps, RainViewer radar). Run again if a layer or palette changes:
//   node scripts/gen-legends.mjs
import { writeFileSync } from 'node:fs';

// GIBS layer identifier → which colormap section to use (default: first one with units/continuous legend).
const GIBS = {
  IMERG_Precipitation_Rate: 'Rain Rate',
  MODIS_Terra_Cloud_Top_Temp_Day: null,
  MODIS_Combined_MAIAC_L2G_AerosolOpticalDepth: null,
  OMPS_NOAA21_NadirMapper_AerosolIndex_380: null,
  AIRS_L2_Carbon_Monoxide_500hPa_Volume_Mixing_Ratio_Day: null,
  GHRSST_L4_MUR_Sea_Surface_Temperature: null,
  GHRSST_L4_MUR_Sea_Surface_Temperature_Anomalies: null,
  MODIS_Terra_NDSI_Snow_Cover: 'Normalized Difference Snow Index',
  OMI_SO2_Middle_Troposphere: null,
  OMI_Ozone_DOAS_Total_Column: null,
  MODIS_Terra_Land_Surface_Temp_Day: null,
  AIRS_L3_Surface_Air_Temperature_Daily_Day: null,
  GHRSST_L4_MUR_Sea_Ice_Concentration: null,
  'GOES-East_ABI_Band13_Clean_Infrared': null,
  MERRA2_2m_Air_Temperature_Monthly: null,
  VIIRS_NOAA20_NDVI_8Day: 'Vegetation Indices',
  SMAP_L4_Analyzed_Root_Zone_Soil_Moisture: 'Soil Moisture',
  VIIRS_NOAA20_GapFilled_BRDF_Corrected_DayNightBand_Radiance: 'Radiance',
  VIIRS_NOAA20_Chlorophyll_a: 'Chlorophyll',
  SMAP_L3_Sea_Surface_Salinity_CAP_8Day_RunningMean: 'Sea Surface Salinity',
  GPW_Population_Density_2020: null,
  Agricultural_Lands_Croplands_2000: null,
  Agricultural_Lands_Pastures_2000: null,
};
const STOPS = 9;
// Where GIBS's own labels read badly in three slots.
const LABELS = {
  MODIS_Terra_NDSI_Snow_Cover: ['0', '50', '100 % snow'],
  VIIRS_NOAA20_NDVI_8Day: ['0 bare', '0.4', '1 dense'],
  SMAP_L4_Analyzed_Root_Zone_Soil_Moisture: ['0 dry', '35', '70+ % water'],
  VIIRS_NOAA20_GapFilled_BRDF_Corrected_DayNightBand_Radiance: ['dark', '10', '38+ nW/(cm² sr)'],
  VIIRS_NOAA20_Chlorophyll_a: ['0.01', '0.45', '20+ mg/m³'],
  SMAP_L3_Sea_Surface_Salinity_CAP_8Day_RunningMean: ['30', '35', '40+ g/kg'],
  GPW_Population_Density_2020: ['1', '60', '1,000+ per km²'],
  Agricultural_Lands_Croplands_2000: ['10', '55', '100 %'],
  Agricultural_Lands_Pastures_2000: ['10', '55', '100 %'],
};

const unescape = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n));
const attr = (tag, name) => { const m = tag.match(new RegExp(`\\b${name}="([^"]*)"`)); return m ? unescape(m[1]) : undefined; };
const hex = (rgb) => '#' + rgb.split(',').map((v) => (+v).toString(16).padStart(2, '0')).join('');
const sample = (arr, n) => (arr.length <= n ? arr : Array.from({ length: n }, (_, i) => arr[Math.round((i * (arr.length - 1)) / (n - 1))]));
/** Kelvin labels read better in °C. */
const kToC = (label) => label.replace(/-?\d+(\.\d+)?/, (v) => String(Math.round(+v - 273.15)));

const out = {};
const caps = await (await fetch('https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/1.0.0/WMTSCapabilities.xml')).text();
for (const [layer, section] of Object.entries(GIBS)) {
  const i = caps.indexOf(`<ows:Identifier>${layer}</ows:Identifier>`);
  if (i < 0) throw new Error(`GIBS layer not found: ${layer}`);
  const block = caps.slice(caps.lastIndexOf('<Layer>', i), caps.indexOf('</Layer>', i));
  const url = [...block.matchAll(/xlink:href='([^']+\.xml)'/g)].map((m) => m[1]).find((u) => u.includes('/v1.3/'));
  const xml = await (await fetch(url)).text();
  const maps = [...xml.matchAll(/<ColorMap\b[^>]*>[\s\S]*?<\/ColorMap>/g)].map((m) => m[0]);
  const map = maps.find((m) => (section ? attr(m, 'title') === section : /type="continuous"/.test(m)));
  if (!map) throw new Error(`no colormap section for ${layer}`);
  const legend = map.match(/<Legend\b[^>]*>/)[0];
  const entries = [...map.matchAll(/<LegendEntry\b[^>]*>/g)].map((m) => m[0]);
  let units = attr(map.match(/<ColorMap\b[^>]*>/)[0], 'units') ?? '';
  const labelled = entries.filter((e) => attr(e, 'showLabel') === 'true').map((e) => attr(e, 'label'));
  let labels = [attr(legend, 'minLabel') ?? attr(entries[0], 'tooltip'), labelled[Math.floor(labelled.length / 2)] ?? '', attr(legend, 'maxLabel') ?? attr(entries.at(-1), 'tooltip')];
  if (units === 'K') { labels = labels.map(kToC); units = '°C'; }
  if (units) labels[labels.length - 1] += ` ${units}`;
  out[layer] = { stops: sample(entries.map((e) => hex(attr(e, 'rgb'))), STOPS), labels: LABELS[layer] ?? labels };
}

// RainViewer "Universal Blue" (color scheme 2, what the radar layer requests), 10–65 dBZ.
const csv = (await (await fetch('https://www.rainviewer.com/files/rainviewer_api_colors_table.csv')).text()).trim().split('\n').map((l) => l.split(','));
const col = csv[0].indexOf('Universal Blue');
const rows = csv.slice(1).filter((r) => +r[0] >= 10 && +r[0] <= 65);
out.rainviewer = { stops: sample(rows.map((r) => r[col].slice(0, 7)), STOPS), labels: ['light', '40 dBZ', 'extreme'] };

writeFileSync(new URL('../src/legends.gen.ts', import.meta.url),
  `// Generated by scripts/gen-legends.mjs from NASA GIBS colormaps and RainViewer's color table. Don't edit.\n` +
  `export const PALETTES: Record<string, { stops: string[]; labels: string[] }> = ${JSON.stringify(out, null, 2)};\n`);
console.log(Object.keys(out).length, 'palettes written');
