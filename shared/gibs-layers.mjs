// NASA GIBS products drawn by date: app layer id → [GIBS layer, tile matrix set level].
// The relay asks GIBS which days each one really has (server/coverage.mjs).
export const GIBS_DATED = {
  'precip-sat': ['IMERG_Precipitation_Rate', 6],
  cloudtop: ['MODIS_Terra_Cloud_Top_Temp_Day', 6],
  truecolor: ['MODIS_Terra_CorrectedReflectance_TrueColor', 9],
  'truecolor-viirs': ['VIIRS_NOAA20_CorrectedReflectance_TrueColor', 9],
  'truecolor-aqua': ['MODIS_Aqua_CorrectedReflectance_TrueColor', 9],
  aod: ['MODIS_Combined_MAIAC_L2G_AerosolOpticalDepth', 7],
  'aerosol-index': ['OMPS_NOAA21_NadirMapper_AerosolIndex_380', 6],
  co: ['AIRS_L2_Carbon_Monoxide_500hPa_Volume_Mixing_Ratio_Day', 6],
  sst: ['GHRSST_L4_MUR_Sea_Surface_Temperature', 7],
  'sst-anom': ['GHRSST_L4_MUR_Sea_Surface_Temperature_Anomalies', 7],
  snow: ['MODIS_Terra_NDSI_Snow_Cover', 8],
  'ozone-sat': ['OMI_Ozone_DOAS_Total_Column', 6],
  lst: ['MODIS_Terra_Land_Surface_Temp_Day', 7],
  'airs-t': ['AIRS_L3_Surface_Air_Temperature_Daily_Day', 6],
  'merra-t': ['MERRA2_2m_Air_Temperature_Monthly', 6],
  'sea-ice': ['GHRSST_L4_MUR_Sea_Ice_Concentration', 7],
  so2: ['OMI_SO2_Middle_Troposphere', 6],
  vegetation: ['VIIRS_NOAA20_NDVI_8Day', 8],
  'soil-moisture': ['SMAP_L4_Analyzed_Root_Zone_Soil_Moisture', 6],
  disturbance: ['OPERA_L3_DIST-ALERT-HLS_Color_Index', 12],
  'nightlights-daily': ['VIIRS_NOAA20_GapFilled_BRDF_Corrected_DayNightBand_Radiance', 8],
  'flood-water': ['VIIRS_Combined_Flood_3-Day', 9],
  chlorophyll: ['VIIRS_NOAA20_Chlorophyll_a', 7],
  salinity: ['SMAP_L3_Sea_Surface_Salinity_CAP_8Day_RunningMean', 6],
};

// Satellites fail and retire (Terra's daily images stop on 2 December 2026). The same product from another
// satellite fills the days the first one lacks: app layer id → [GIBS layer, level, satellite], best first.
export const GIBS_BACKUP = {
  truecolor: [['MODIS_Aqua_CorrectedReflectance_TrueColor', 9, 'Aqua']],
  'truecolor-aqua': [['VIIRS_NOAA21_CorrectedReflectance_TrueColor', 9, 'NOAA-21']],
  'truecolor-viirs': [['VIIRS_NOAA21_CorrectedReflectance_TrueColor', 9, 'NOAA-21']],
  cloudtop: [['MODIS_Aqua_Cloud_Top_Temp_Day', 6, 'Aqua']],
  snow: [['MODIS_Aqua_NDSI_Snow_Cover', 8, 'Aqua'], ['VIIRS_NOAA20_NDSI_Snow_Cover', 8, 'NOAA-20']],
  vegetation: [['VIIRS_NOAA21_NDVI_8Day', 8, 'NOAA-21']],
  'nightlights-daily': [['VIIRS_NOAA21_GapFilled_BRDF_Corrected_DayNightBand_Radiance', 8, 'NOAA-21']],
  chlorophyll: [['VIIRS_NOAA21_Chlorophyll_a', 7, 'NOAA-21']],
  lst: [['MODIS_Aqua_Land_Surface_Temp_Day', 7, 'Aqua']],
};
/** Every GIBS product that can serve an app layer, preferred first. */
export const gibsSources = (id) => (GIBS_DATED[id] ? [GIBS_DATED[id], ...(GIBS_BACKUP[id] ?? [])] : []);
