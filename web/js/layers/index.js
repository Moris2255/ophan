// Alle Ebenen, in der Reihenfolge der linken Leiste. Neue Ebene? Hier eintragen.
import cameras from './cameras.js';
import flights from './flights.js';
import satellites from './satellites.js';
import severe from './severe.js';
import ships from './ships.js';
import trains from './trains.js';

export const layers = [flights, ships, trains, satellites, severe, cameras];
