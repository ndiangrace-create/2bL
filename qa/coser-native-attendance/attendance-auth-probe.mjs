import {readFileSync} from 'node:fs';import {parse} from 'acorn';import {createHash} from 'node:crypto';
const src=readFileSync(process.argv[2],'utf8'),digest=createHash('sha256').update(src).digest('hex');if(digest!=='792cf29de09944a9542ac31c2ceb3f2d22cba04a319122dc7be85a73ec163165')throw Error('ATTENDANCE_PIN');
const ast=parse(src,{ecmaVersion:'latest',sourceType:'module'}),props=new Set();
function walk(n){if(!n?.type)return;const p=n.type==='MemberExpression'?(n.property?.name??n.property?.value):n.type==='Property'?(n.key?.name??n.key?.value):null;if(typeof p==='string'&&/^coordinatorCan[A-Za-z]+$/.test(p))props.add(p);for(const [k,v] of Object.entries(n)){if(['start','end','loc'].includes(k))continue;if(Array.isArray(v))for(const x of v)walk(x);else if(v?.type)walk(v);}}
walk(ast);console.log('ATTENDANCE_AUTH_FIELDS '+JSON.stringify([...props].sort()));
