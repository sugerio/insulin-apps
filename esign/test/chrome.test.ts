// The browser tests' Chrome (helpers/chrome.ts), with shell scripts standing in for it: a start is ready only when its
// DevToolsActivePort begins with a whole port; a start that exits, or isn't ready in time, is stopped and made once
// more with a fresh profile, and the test is told which happened, how long it took, how it ended and the end of its
// stderr. Stopping sends SIGTERM, then SIGKILL, until the exit is seen, and removes the profile. A test's stops all run,
// Chrome's among them, and then what failed is thrown.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {existsSync} from 'node:fs';
import {chmod,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {startChrome,stopAll,type Chrome} from './helpers/chrome.ts';

const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));
const alive=(pid:number)=>{try{process.kill(pid,0);return true;}catch{return false;}};
/** A stand-in for Chrome in a fresh folder: `$profile` is its --user-data-dir; each start appends its pid to `starts`. */
async function fake(body:string){
 const dir=await mkdtemp(join(tmpdir(),'esign-chrome-helper-')),executable=join(dir,'chrome.sh');
 await writeFile(executable,`#!/bin/sh\nfor a in "$@"; do case "$a" in --user-data-dir=*) profile=\${a#--user-data-dir=};; esac; done\necho $$ >> "${dir}/starts"\n${body}\n`);
 await chmod(executable,0o755);
 const diagnostics:string[]=[];
 const options={dir,proxyPort:9,executable,diagnostic:(line:string)=>{diagnostics.push(line);},startupMs:1000,graceMs:500};
 const starts=async()=>existsSync(join(dir,'starts'))?(await readFile(join(dir,'starts'),'utf8')).trim().split('\n').map(Number):[];
 return {dir,options,diagnostics,starts,remove:()=>rm(dir,{recursive:true,force:true})};
}
const port=(value:string)=>`mkdir -p "$profile" && printf '${value}' > "$profile/DevToolsActivePort"`;
const READY=port('4242\\n/devtools/browser/synthetic');

test('a Chrome that exits at once is started once more with a fresh profile, then fails naming its exit code and what it printed',{timeout:60000},async()=>{
 const f=await fake('mkdir -p "$profile" && : > "$profile/Local State"\necho "synthetic: no display for $(basename "$profile")" >&2\nexit 3');
 try{
  // A deadline far away: an exit is seen at once, not when the deadline passes.
  const started=Date.now();
  await assert.rejects(startChrome({...f.options,startupMs:20000}),(error:Error)=>{
   assert.match(error.message,/first start exited after \d+\.\d s \(exit code 3\); its stderr ended "synthetic: no display for chrome\\n"/);
   assert.match(error.message,/second start, with a fresh profile, exited after \d+\.\d s \(exit code 3\); its stderr ended "synthetic: no display for chrome-2\\n"/);
   return true;
  });
  assert.ok(Date.now()-started<10000,'fails without waiting for the deadline');
  assert.equal((await f.starts()).length,2,'one more start, no other');
  assert.equal(f.diagnostics.length,1);assert.match(f.diagnostics[0]!,/^Chrome: the first start exited after \d+\.\d s \(exit code 3\).*synthetic: no display for chrome\\n.*starting it once more/);
  assert.ok(!existsSync(join(f.dir,'chrome'))&&!existsSync(join(f.dir,'chrome-2')),'both profiles removed');
 }finally{await f.remove();}
});

test('a Chrome killed by a signal is named by its signal, not taken as still running',{timeout:60000},async()=>{
 const f=await fake('echo "synthetic: crashing" >&2\nulimit -c 0\nkill -SEGV $$');
 try{
  await assert.rejects(startChrome({...f.options,startupMs:20000}),/first start exited after \d+\.\d s \(signal SIGSEGV\).*second start, with a fresh profile, exited after \d+\.\d s \(signal SIGSEGV\)/);
  assert.equal((await f.starts()).length,2);
 }finally{await f.remove();}
});

test('a start whose processes outlive it by more than 2 s is reported so',{timeout:60000},async()=>{
 // Each start leaves a process holding its stderr, and notes its pid in `helpers`.
 const f=await fake('(trap "" TERM; exec sleep 4) &\necho $! >> "$(dirname "$profile")/helpers"\necho "synthetic: left a process behind" >&2\nexit 3');
 try{
  await assert.rejects(startChrome({...f.options,startupMs:20000}),/first start exited after \d+\.\d s \(exit code 3\), and a process it started still held its stderr 2\.0 s later; its stderr ended "synthetic: left a process behind\\n"/);
 }finally{
  const helpers=join(f.dir,'helpers');
  // Never pid 0, from a blank line: that would kill this whole process group.
  if(existsSync(helpers))for(const pid of (await readFile(helpers,'utf8')).trim().split('\n').map(Number).filter(pid=>pid>0))try{process.kill(pid,'SIGKILL');}catch{}
  await f.remove();
 }
});

test('a Chrome that cannot be started says so, twice',{timeout:60000},async()=>{
 const f=await fake('exit 0');
 try{
  await assert.rejects(startChrome({...f.options,executable:join(f.dir,'missing-chrome')}),/first start exited after \d+\.\d s \(could not be started: spawn \S+ ENOENT\).*second start, with a fresh profile, exited after \d+\.\d s \(could not be started: spawn \S+ ENOENT\)/);
 }finally{await f.remove();}
});

test('a Chrome that cannot be started for want of file descriptors fails the test with the reason, twice, not the whole run',{timeout:60000},async()=>{
 const f=await fake('exit 0');
 try{
  // In a node of its own with few file descriptors, all taken before the start, so spawning fails with EMFILE.
  const options=JSON.stringify({dir:f.dir,proxyPort:9,executable:f.options.executable,startupMs:1000,graceMs:500});
  const program=`import {openSync,closeSync} from 'node:fs';import {startChrome} from ${JSON.stringify(new URL('./helpers/chrome.ts',import.meta.url).href)};
const fds=[];try{for(;;)fds.push(openSync('/dev/null','r'));}catch{}
const outcome=await startChrome({...${options},diagnostic:()=>{}}).then(()=>'started',(error)=>error.message);
for(const fd of fds)closeSync(fd);console.log(JSON.stringify(outcome));`;
  const {stdout}=await new Promise<{stdout:string}>((resolve,reject)=>execFile('/bin/sh',['-c','ulimit -n 64 && exec "$0" --input-type=module -e "$1"',process.execPath,program],{timeout:30000},(error,stdout,stderr)=>error?reject(new Error(`${error.message}\n${stderr}`)):resolve({stdout})));
  const outcome=JSON.parse(stdout) as string;
  assert.match(outcome,/first start exited after \d+\.\d s \(could not be started: spawn \S+ EMFILE\).*second start, with a fresh profile, exited after \d+\.\d s \(could not be started: spawn \S+ EMFILE\)/);
 }finally{await f.remove();}
});

test('only the end of a long stderr is kept',{timeout:60000},async()=>{
 const f=await fake('i=0; while [ $i -lt 3000 ]; do echo "synthetic noise $i, a line long enough to fill the buffer sooner" >&2; i=$((i+1)); done\necho "synthetic: the last line" >&2\nexit 1');
 try{
  await assert.rejects(startChrome({...f.options,startupMs:20000}),(error:Error)=>{
   assert.match(error.message,/first start exited after .*second start, with a fresh profile, exited after /);
   const tails=[...error.message.matchAll(/its stderr ended ("(?:[^"\\]|\\.)*")/g)].map(m=>JSON.parse(m[1]!) as string);
   assert.equal(tails.length,2);
   for(const tail of tails){assert.ok(tail.startsWith('…')&&tail.endsWith('synthetic: the last line\n'));assert.ok(tail.length<=4097,`kept ${tail.length}`);assert.ok(!tail.includes('synthetic noise 0,'));}
   return true;
  });
 }finally{await f.remove();}
});

test('a Chrome that never writes its port, and ignores SIGTERM, is killed after each deadline and the test fails saying how long it waited',{timeout:60000},async()=>{
 const f=await fake('echo "synthetic: waiting for nothing" >&2\ntrap "" TERM\nwhile :; do sleep 1; done');
 try{
  const started=Date.now();
  await assert.rejects(startChrome(f.options),(error:Error)=>{
   assert.match(error.message,/first start was not ready after \d+\.\d s \(no DevToolsActivePort\), still running 0\.5 s after SIGTERM, then ended by SIGKILL \(signal SIGKILL\); its stderr ended "synthetic: waiting for nothing\\n"/);
   assert.match(error.message,/second start, with a fresh profile, was not ready after \d+\.\d s \(no DevToolsActivePort\), still running 0\.5 s after SIGTERM, then ended by SIGKILL/);
   return true;
  });
  const took=Date.now()-started;assert.ok(took>=3000&&took<20000,`both deadlines and stops: ${took} ms`);
  const pids=await f.starts();assert.equal(pids.length,2);for(const pid of pids)assert.equal(alive(pid),false,`start ${pid} was stopped`);
 }finally{await f.remove();}
});

test('a DevToolsActivePort still partly written at the deadline is quoted in the failure',{timeout:60000},async()=>{
 const f=await fake(`${port('4242')}\nexec sleep 30`);
 try{
  // A deadline the stand-in is sure to have written the file by, however busy the machine.
  await assert.rejects(startChrome({...f.options,startupMs:3000}),/first start was not ready after \d+\.\d s \(DevToolsActivePort held "4242"\), ended by SIGTERM \(signal SIGTERM\).*second start, with a fresh profile, was not ready after \d+\.\d s \(DevToolsActivePort held "4242"\)/);
 }finally{await f.remove();}
});

test('a profile that cannot be removed after Chrome was stopped is reported as that, not as a Chrome still running',{timeout:60000,skip:process.getuid?.()===0&&'root can remove any profile'},async()=>{
 // A folder in the profile whose contents can't be removed: no write permission on it. A deadline it is sure to be made by.
 const f=await fake('mkdir -p "$profile/locked/synthetic" && chmod 500 "$profile/locked"\nexec sleep 30');
 try{
  await assert.rejects(startChrome({...f.options,startupMs:3000}),(error:Error)=>{
   assert.match(error.message,/first start was not ready after \d+\.\d s \(no DevToolsActivePort\), ended by SIGTERM \(signal SIGTERM\); its stderr was empty; its profile could not be removed: \S+/);
   assert.match(error.message,/second start, with a fresh profile, was not ready after \d+\.\d s \(no DevToolsActivePort\), ended by SIGTERM \(signal SIGTERM\); its stderr was empty; its profile could not be removed: /);
   assert.doesNotMatch(error.message,/not stopped/);
   return true;
  });
  assert.equal((await f.starts()).length,2,'a stopped start is followed by one more');
 }finally{
  for(const profile of ['chrome','chrome-2'])if(existsSync(join(f.dir,profile,'locked')))await chmod(join(f.dir,profile,'locked'),0o700);
  await f.remove();
 }
});

test('a first start that is never ready is stopped, and a second that is passes, with a diagnostic line',{timeout:60000},async()=>{
 const f=await fake(`if [ ! -e "$(dirname "$profile")/first" ]; then : > "$(dirname "$profile")/first"; mkdir -p "$profile" && : > "$profile/Local State"; echo "synthetic: first start stuck" >&2; exec sleep 30; fi\n${READY}\nexec sleep 30`);
 let chrome:Chrome|undefined;
 try{
  chrome=await startChrome(f.options);
  assert.equal(chrome.port,4242);
  assert.equal(f.diagnostics.length,2);
  assert.match(f.diagnostics[0]!,/^Chrome: the first start was not ready after \d+\.\d s \(no DevToolsActivePort\), ended by SIGTERM \(signal SIGTERM\); its stderr ended "synthetic: first start stuck\\n"; starting it once more with a fresh profile$/);
  assert.match(f.diagnostics[1]!,/^Chrome: the second start, with a fresh profile, was ready after \d+\.\d s$/);
  const [first]=await f.starts();assert.equal(alive(first!),false,'the first start was stopped before the second');
  await chrome.stop();
  assert.ok(!existsSync(join(f.dir,'chrome'))&&!existsSync(join(f.dir,'chrome-2')),'both profiles removed');
 }finally{await chrome?.stop();await f.remove();}
});

test('an empty, partial, zero or out-of-range DevToolsActivePort is not ready yet',{timeout:60000},async()=>{
 const f=await fake(['','42','0\\n/devtools/browser/synthetic','70000\\n/devtools/browser/synthetic'].map(value=>`${port(value)}\nsleep 0.2`).join('\n')+`\n${READY}\nexec sleep 30`);
 let chrome:Chrome|undefined;
 try{
  const started=Date.now();chrome=await startChrome({...f.options,startupMs:20000});
  assert.equal(chrome.port,4242);assert.ok(Date.now()-started>=800,'waited for the whole port');
  assert.deepEqual(f.diagnostics,[],'ready at the first start');
 }finally{await chrome?.stop();await f.remove();}
});

test('stopping kills a Chrome that ignores SIGTERM, waits for it and for the processes it started, and removes its profile',{timeout:60000},async()=>{
 // A process it started shares its stderr, and ends (leaving `helper-done`) a second after Chrome is ready.
 const f=await fake(`(trap "" TERM; sleep 1; : > "$(dirname "$profile")/helper-done") &\n${READY}\ntrap "" TERM\nwhile :; do sleep 1; done`);
 let chrome:Chrome|undefined;
 try{
  chrome=await startChrome(f.options);const [pid]=await f.starts();
  const started=Date.now();await Promise.all([chrome.stop(),chrome.stop()]);const took=Date.now()-started;
  assert.ok(took>=500&&took<10000,`SIGTERM, the wait, then SIGKILL: ${took} ms`);
  assert.equal(alive(pid!),false);assert.ok(existsSync(join(f.dir,'helper-done')),'the process it started ended before the stop did');
  assert.equal(existsSync(join(f.dir,'chrome')),false,'its profile removed once it exited');
 }finally{await chrome?.stop();await f.remove();}
});

test('stopping a Chrome that has already exited waits for no exit',{timeout:60000},async()=>{
 const f=await fake(`${READY}\nwhile [ ! -e "$(dirname "$profile")/go" ]; do sleep 0.05; done\nexit 0`);
 let chrome:Chrome|undefined;
 try{
  // A long grace: a stop that waited for an exit it had missed would take at least that.
  chrome=await startChrome({...f.options,graceMs:5000});const [pid]=await f.starts();
  await writeFile(join(f.dir,'go'),'');for(let i=0;i<100&&alive(pid!);i++)await sleep(50);await sleep(200);
  assert.equal(alive(pid!),false,'it exited');
  const started=Date.now();await chrome.stop();assert.ok(Date.now()-started<4000,'no wait for an exit that already happened');
  assert.equal(existsSync(join(f.dir,'chrome')),false);
 }finally{await chrome?.stop();await f.remove();}
});

test('every stop of a test runs, the last added first, even after one fails; then what failed is thrown, after the error the test already had',async()=>{
 const ran:string[]=[];
 const stop=(name:string,fail=false)=>async()=>{ran.push(name);if(fail)throw new Error(`synthetic: ${name} failed`);};
 const quiet=[stop('proxy'),stop('chrome')];
 await stopAll(quiet);
 assert.deepEqual(ran,['chrome','proxy']);assert.deepEqual(quiet,[],'the stops are taken from the list, so a second call runs none');
 ran.length=0;
 await assert.rejects(stopAll([stop('miniflare'),stop('folder'),stop('chrome',true),stop('socket')]),(error:Error)=>{
  assert.ok(!(error instanceof AggregateError),'one failure is thrown as it is');assert.equal(error.message,'synthetic: chrome failed');return true;
 });
 assert.deepEqual(ran,['socket','chrome','folder','miniflare']);
 ran.length=0;
 await assert.rejects(stopAll([stop('folder',true),stop('chrome',true)]),(error:Error)=>{
  assert.ok(error instanceof AggregateError);assert.deepEqual(error.errors.map(e=>(e as Error).message),['synthetic: chrome failed','synthetic: folder failed']);
  assert.equal(error.message,'2 stops failed: synthetic: chrome failed; synthetic: folder failed');return true;
 });
 assert.deepEqual(ran,['chrome','folder']);
 // A test that already failed (a start that threw) keeps its own error, first.
 ran.length=0;const failed=new Error('synthetic: the start failed');
 await assert.rejects(stopAll([stop('folder')],failed),(error:Error)=>error===failed);
 await assert.rejects(stopAll([stop('folder'),stop('chrome',true)],failed),(error:Error)=>{
  assert.ok(error instanceof AggregateError);assert.equal(error.errors[0],failed);assert.equal((error.errors[1] as Error).message,'synthetic: chrome failed');
  assert.equal(error.message,'synthetic: the start failed; and 1 stop failed: synthetic: chrome failed');return true;
 });
 assert.deepEqual(ran,['folder','chrome','folder']);
 // Even an error that is `undefined` is kept.
 await assert.rejects(stopAll([stop('chrome',true)],undefined),(error:Error)=>{
  assert.ok(error instanceof AggregateError);assert.equal(error.errors.length,2);assert.equal(error.errors[0],undefined);return true;
 });
});

test('a ready Chrome whose profile cannot be removed fails the test\'s stops, after every other stop ran',{timeout:60000,skip:process.getuid?.()===0&&'root can remove any profile'},async()=>{
 // Ready, with a folder in its profile whose contents can't be removed (no write permission on it), made before its port.
 const f=await fake(`mkdir -p "$profile/locked/synthetic" && chmod 500 "$profile/locked"\n${READY}\nexec sleep 30`);
 let chrome:Chrome|undefined;
 try{
  // A deadline far away, however busy the machine: a start that timed out would lock a second profile too.
  chrome=await startChrome({...f.options,startupMs:20000});const [pid]=await f.starts();const ran:string[]=[];
  await assert.rejects(stopAll([async()=>{ran.push('proxy');},()=>chrome!.stop(),async()=>{ran.push('socket');}]),(error:Error)=>{
   assert.ok(!(error instanceof AggregateError));assert.match(error.message,/EACCES|EPERM/);assert.match(error.message,/locked/);return true;
  });
  assert.deepEqual(ran,['socket','proxy'],'the stops after Chrome\'s and before it ran');
  assert.equal(alive(pid!),false,'Chrome was stopped');
 }finally{
  for(const profile of ['chrome','chrome-2'])if(existsSync(join(f.dir,profile,'locked')))await chmod(join(f.dir,profile,'locked'),0o700);
  await chrome?.stop().catch(()=>{});await f.remove();
 }
});
