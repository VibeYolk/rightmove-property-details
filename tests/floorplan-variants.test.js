'use strict';
const assert = require('node:assert/strict');
const {readFloorplanText: read, toMetricArea} = require('../parser');
let count = 0;
function expect(text, metric, exclusion) {
  const r = read(text);
  const actual = r.garageAreas?.excluding ?? toMetricArea(r.area);
  assert.equal(actual, metric, JSON.stringify({text,r}));
  assert.equal(r.garageAreas?.excludedStructure, exclusion, text);
  count++;
}
function reject(text) {
  const r = read(text);
  assert.notEqual(r.status,'ok', JSON.stringify({text,r}));
  count++;
}
for (const label of ['Total floor area', 'G.I.A.', 'Gross internal area', 'Internal floor area (approx.)',
  'Net internal area','GIFA','Overall area','Approximate gross internal\nfloor area','Total floor plan area','Total living area']) {
  for (const metric of ['105.38 m²','105.38 SQ.M.','105.38 square metres','105,38 sqm','105.38 m2']) {
    for (const imperial of ['1,134 sq ft','1134 ft²','1 134 SQ.FT.']) {
      for (const sep of [' / ', ' - ', ' — ', ' = ', '\n', ' | ']) {
        for (const pair of [metric+sep+imperial, imperial+sep+metric]) {
          const line = label + ': ' + pair;
          expect(line,'105.38 sq m');
          expect(line+'\n(Excluding Garage)','105.38 sq m','garage');
          reject(line+'\n(Including garage)');
          reject(line.replace(imperial, '2,134 sqft'));
        }
      }
    }
  }
}
for (const name of ['garage','balcony','outbuilding','terrace','garden','loft']) {
  expect('Total area excl. '+name+': 90 sqm','90 sq m',name);
  expect('Including '+name+' total area: 110 sqm\nTotal area excluding '+name+': 90 sqm','90 sq m',name);
  reject('Total floor area: 100 sqm with '+name);
  reject(name+' floor area: 100 sqm');
}
for (const line of ['GIA 78 sq m\nTotal Area 89 sq m','Bedroom 1\nFloor area 45 sq m',
  'Ground floor area 50 sqm\nFirst floor area 60 sqm','Total area 40-60 sqm',
  'Total area: 15m x 6m','floor area: 1.5 m x 12 sq m','Living area 12 sqm','GIA 57 m?','Total area 50 sqm + 12 sqm',
  'Proposed gross internal area 100 sqm','Plot area 300 sq m','Gross Internal Area 50 sqm (inc garage)',
  'Total floor area 120 sqm\nGarage area 20 sqm','GIA 70 sqm\nGIA 80 sqm',
  'Total area excluding unknown structure 55 sqm','GIA 6O sqm',
  'Total area: 125 sqm (including balcony)\nBalcony 20 sqm',
  'Internal area 90 m²\nGarage area 10 m²\nTotal area 120 m²']) reject(line);
expect('GIA 1,134 ft²','≈ 105.4 sq m');
expect('Gross internal area: 105.38 sq m\nFirst floor: 50 sqm\nGround floor: 55.38 sqm','105.38 sq m');
expect('Total area 100 sqm\nGarage area 10 sqm\nGross internal area 90 sqm','90 sq m','garage');
console.log(count+' generated and targeted floorplan cases passed');
