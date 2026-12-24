// Panel and map ordering. Every layer's group must appear in GROUP_ORDER, and every
// map-drawn group (rasters, fields, relief) in MAP_Z — tests enforce both.

/** Order of groups in the side panel. */
export const GROUP_ORDER = ['Movement', 'Marine life', 'Hazards', 'Volcanoes', 'Weather', 'Temperature', 'Air quality', 'Space', 'Ocean & ice', 'Land & people', 'Geophysics', 'Imagery', 'Context'];

/** Map (non-deck) layers stack by group, bottom to top; basemap labels stay above all of them. */
// 'Movement' (vessel traffic) sits above 'Context' so night shading darkens the ground, not the data.
export const MAP_Z = ['Imagery', 'Geophysics', 'Land & people', 'Ocean & ice', 'Temperature', 'Air quality', 'Volcanoes', 'Weather', 'Hazards', 'Context', 'Movement'];
