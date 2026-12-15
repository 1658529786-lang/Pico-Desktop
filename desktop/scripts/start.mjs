import {spawn} from 'node:child_process';
import {exe} from './paths.mjs';
const p=spawn(exe,[],{detached:true,windowsHide:false,stdio:'ignore'});
p.unref();
