import fs from 'node:fs';
const s = fs.readFileSync('functions/_lib/redirect-map.js','utf8');
const m = s.match(/export const redirectMap = (\{.*\});/s);
const obj = JSON.parse(m[1]);
console.log('byId', Object.keys(obj.byId).length);
console.log('byPageId', Object.keys(obj.byPageId).length);
console.log('sample', Object.entries(obj.byId).slice(0,2));