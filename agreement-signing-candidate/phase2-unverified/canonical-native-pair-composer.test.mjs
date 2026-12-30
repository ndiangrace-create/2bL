import assert from 'node:assert/strict';import {combineDisjoint} from './canonical-native-pair-composer.mjs';
const source='const a = 1; const b = 2; export default [a,b];';
const ai=source.indexOf('1'),bi=source.indexOf('2'),groups=[{name:'submission',candidate:source.slice(0,ai)+'100'+source.slice(ai+1),edits:[{id:'a',start:ai,end:ai+1,original:'1',text:'100'}]},{name:'review',candidate:source.slice(0,bi)+'200'+source.slice(bi+1),edits:[{label:'b',start:bi,end:bi+1,original:'2',replacement:'200'}]}];
const r=combineDisjoint(source,groups);assert.equal(r.report.editCount,2);assert.equal(r.report.standaloneInverse,true);assert.ok(r.candidate.includes('100'));assert.ok(r.candidate.includes('200'));
assert.throws(()=>combineDisjoint(source,[groups[0],{...groups[1],edits:[{label:'bad',start:ai,end:ai+1,original:'1',replacement:'4'}]}]),/OVERLAP/);console.log('PASS disjoint canonical/review union, both independent inverse receipts, overlap fails closed');
