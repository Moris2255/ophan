import cameras from './cameras.js';
import events from './events.js';
import flights from './flights.js';
import launches from './launches.js';
import lightning from './lightning.js';
import satellites from './satellites.js';
import severe from './severe.js';
import ships from './ships.js';
import trains from './trains.js';

export const layers = [flights, ships, trains, satellites, severe, lightning, launches, events, cameras];
