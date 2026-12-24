import type { RasterDef } from './types';
import { gibsDaily, GIBS_SRC, paletteLegend } from './util';

// What grows, lives and floods on Earth: more NASA satellite maps by day, and a few fixed ones.
const chips = (list: [string, string][]) => `<div class="chips">${list.map(([c, l]) => `<span><i style="background:${c}"></i>${l}</span>`).join('')}</div>`;
const LAND = 'Land & people';
/** GIBS layers without dates. */
const fixed = (layer: string, level: number) => () => [`https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/${layer}/default/default/GoogleMapsCompatible_Level${level}/{z}/{y}/{x}.png`];
const sedac = (label: string) => ({ label: `${label} via NASA GIBS`, url: 'https://worldview.earthdata.nasa.gov' });

export const LAND_LAYERS: RasterDef[] = [
  {
    id: 'vegetation', name: 'Vegetation greenness (NDVI)', group: LAND, kind: 'raster', dated: true,
    legend: paletteLegend('VIIRS_NOAA20_NDVI_8Day'),
    desc: 'How green the land is, over the last 8 days: forests and growing crops near 1, deserts and snow near 0.',
    source: GIBS_SRC, maxzoom: 8, opacity: 0.85, history: 'Daily since September 2025.',
    tiles: gibsDaily('vegetation', 'png'),
  },
  {
    id: 'soil-moisture', name: 'Soil moisture (root zone)', group: LAND, kind: 'raster', dated: true,
    legend: paletteLegend('SMAP_L4_Analyzed_Root_Zone_Soil_Moisture'),
    desc: 'Water in the top meter of soil: NASA’s SMAP satellite blended with a model. Low values can be normal for a place, so this isn’t a drought map.',
    source: GIBS_SRC, maxzoom: 6, opacity: 0.8, history: 'Daily since 31 March 2015, about 3 days behind.',
    tiles: gibsDaily('soil-moisture', 'png'),
  },
  {
    id: 'disturbance', name: 'Vegetation loss (forests, fields)', group: LAND, kind: 'raster', dated: true,
    legend: chips([['rgb(0,136,136)', 'first seen'], ['rgb(228,135,39)', 'likely'], ['rgb(224,27,7)', 'confirmed, half or more lost'], ['rgb(222,224,67)', 'confirmed, less']]),
    desc: 'Places where plants have recently disappeared, 30 m sharp. The cause can be logging, fire, storms, drought or harvest; the map doesn’t say which. Each day fills in only the strips of land that satellites passed. Zoom in to see it.',
    source: GIBS_SRC, maxzoom: 12, opacity: 1, history: 'Daily since January 2023, about 2 days behind.',
    tiles: gibsDaily('disturbance', 'png'),
  },
  {
    id: 'nightlights-daily', name: 'Night lights (daily)', group: LAND, kind: 'raster', dated: true,
    legend: paletteLegend('VIIRS_NOAA20_GapFilled_BRDF_Corrected_DayNightBand_Radiance'),
    desc: 'Light that towns, fires, fishing fleets and gas flares send up at night, without moonlight; cloudy nights are filled in from earlier ones. Compare two dates to see blackouts.',
    source: GIBS_SRC, maxzoom: 8, opacity: 0.9, history: 'Daily since January 2018, about 2 days behind.',
    tiles: gibsDaily('nightlights-daily', 'png'),
  },
  {
    id: 'population', name: 'Population density (2020)', group: LAND, kind: 'raster',
    legend: paletteLegend('GPW_Population_Density_2020'),
    desc: 'People per square kilometer, from censuses, spread evenly inside each district.',
    source: sedac('GPW v4, CIESIN, Columbia University'), maxzoom: 7, opacity: 0.8, history: 'Fixed: estimate for 2020.',
    tiles: fixed('GPW_Population_Density_2020', 7),
  },
  {
    id: 'croplands', name: 'Croplands (2000)', group: LAND, kind: 'raster',
    legend: paletteLegend('Agricultural_Lands_Croplands_2000'),
    desc: 'Share of the land planted with crops around the year 2000. Farming has moved since, above all in South America and Africa.',
    source: sedac('Ramankutty et al. 2010, SEDAC'), maxzoom: 7, opacity: 0.8, history: 'Fixed: around the year 2000.',
    tiles: fixed('Agricultural_Lands_Croplands_2000', 7),
  },
  {
    id: 'pastures', name: 'Pastures (2000)', group: LAND, kind: 'raster',
    legend: paletteLegend('Agricultural_Lands_Pastures_2000'),
    desc: 'Share of the land used for grazing around the year 2000.',
    source: sedac('Ramankutty et al. 2010, SEDAC'), maxzoom: 7, opacity: 0.8, history: 'Fixed: around the year 2000.',
    tiles: fixed('Agricultural_Lands_Pastures_2000', 7),
  },
  {
    id: 'drought', name: 'Drought (US, this week)', group: 'Hazards', kind: 'raster',
    legend: chips([['rgb(255,255,0)', 'unusually dry'], ['rgb(252,211,127)', 'moderate'], ['rgb(255,170,0)', 'severe'], ['rgb(230,0,0)', 'extreme'], ['rgb(115,0,0)', 'exceptional']]),
    desc: 'Drawn each week by experts from rain, soil, rivers and reports from the ground. New maps come out on Thursdays and show the Tuesday before. United States and Puerto Rico only.',
    source: { label: 'US Drought Monitor (NDMC, USDA, NOAA)', url: 'https://droughtmonitor.unl.edu/' }, maxzoom: 8, opacity: 0.6, historyLimitMs: 7 * 86400_000, history: 'This week’s map only.',
    tiles: () => ['https://ndmcgeodata.unl.edu/cgi-bin/mapserv.exe?map=/ms4w/apps/usdm/map/usdm_current_wms.map&SERVICE=WMS&VERSION=1.3.0&REQUEST=GetMap&LAYERS=usdm_current&STYLES=&FORMAT=image/png&TRANSPARENT=true&CRS=EPSG:3857&WIDTH=256&HEIGHT=256&BBOX={bbox-epsg-3857}'],
  },
  {
    id: 'flood-water', name: 'Flood water (satellite, 3 days)', group: 'Hazards', kind: 'raster', dated: true,
    legend: chips([['rgb(250,30,36)', 'flood'], ['rgb(255,255,0)', 'floods often'], ['rgb(50,210,245)', 'usual water'], ['rgb(175,175,175)', 'not enough data']]),
    desc: 'Water where there usually is none, seen over 3 days. Clouds hide floods, and the shadows of hills can look like one. Zoom in to see it.',
    source: GIBS_SRC, maxzoom: 9, opacity: 0.9, history: 'Daily since June 2025.',
    tiles: gibsDaily('flood-water', 'png'),
  },
  {
    id: 'chlorophyll', name: 'Ocean plankton (chlorophyll)', group: 'Ocean & ice', kind: 'raster', dated: true,
    legend: paletteLegend('VIIRS_NOAA20_Chlorophyll_a'),
    desc: 'Green pigment of tiny drifting plants, the start of the ocean’s food chain. Blank under clouds and in polar night.',
    source: GIBS_SRC, maxzoom: 7, opacity: 0.9, history: 'Daily since December 2017; the newest day takes about two days to fill in.',
    tiles: gibsDaily('chlorophyll', 'png'),
  },
  {
    id: 'salinity', name: 'Sea surface salinity (8 days)', group: 'Ocean & ice', kind: 'raster', dated: true,
    legend: paletteLegend('SMAP_L3_Sea_Surface_Salinity_CAP_8Day_RunningMean'),
    desc: 'Salt in the top of the sea, in grams per kilogram: fresher off big rivers and where it rains a lot, saltier under dry skies.',
    source: GIBS_SRC, maxzoom: 6, opacity: 0.85, history: 'Daily since May 2015, about 9 days behind.',
    tiles: gibsDaily('salinity', 'png'),
  },
];
