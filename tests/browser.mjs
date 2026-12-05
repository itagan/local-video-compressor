import assert from 'node:assert/strict'
import {execFileSync, spawn} from 'node:child_process'
import {mkdtemp,rm,stat} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {chromium} from 'playwright-core'

const dir=await mkdtemp(join(tmpdir(),'framebox-'))
const source=join(dir,'input.mp4')
const url=process.env.PAGE_URL || 'http://127.0.0.1:4189/local-video-compressor/'
const server=spawn('node',['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port','4189','--strictPort'])
let browser
function probe(path) {
  return JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_packets','-show_data_hash','sha256','-of','json',path],{maxBuffer:8e6}))
}
try {
  execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','testsrc2=size=640x360:rate=30','-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','4','-c:v','libx264','-crf','8','-bf','0','-c:a','aac',source])
  const original=probe(source)
  for(let n=0;!process.env.PAGE_URL && n<50;n++){try{if((await fetch(url)).ok)break}catch{}await delay(100)}
  browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']})
  const page=await browser.newPage()
  const requests=[]
  await page.context().route('**/*',route=>{requests.push(route.request());return route.continue()})
  await page.goto(url)
  await page.locator('input[type=file]').setInputFiles({name:'bad.txt',mimeType:'text/plain',buffer:Buffer.from('test')})
  await page.getByRole('status').filter({hasText:'512 MiB'}).waitFor()
  await page.locator('input[type=file]').setInputFiles(source)
  await page.getByText('开始处理').click()
  await page.getByText('取消处理').click()
  await page.getByText('已取消，可以重新开始。').waitFor()
  for(const mode of ['encode','copy','target']){
    await page.locator('input[value='+mode+']').check()
    if(mode==='target'){
      await page.getByLabel('目标单位').selectOption('percent')
      await page.getByLabel('减少比例').selectOption('50')
    }
    await page.getByText('开始处理').click()
    await page.locator('.result,[role=status]').waitFor({timeout:90000})
    assert.equal(await page.locator('[role=status]').allTextContents().then(x=>x.join('')),'')
    for(const player of await page.locator('video').all()){
      assert.ok(await player.evaluate(async v=>{v.muted=true;await v.play();await new Promise(r=>setTimeout(r,180));v.pause();return v.currentTime>0}))
    }
    const download=page.waitForEvent('download')
    await page.getByText('下载 MP4').click()
    const out=join(dir,mode+'.mp4')
    await (await download).saveAs(out)
    const result=probe(out)
    if(mode==='target'){
      assert.ok((await stat(out)).size<=Math.floor((await stat(source)).size/2))
    }
    assert.equal(result.streams.length,2)
    for(const [i,s] of original.streams.entries()){
      const r=result.streams[i]
      for(const k of ['codec_name','width','height','nb_frames','sample_rate','channels','avg_frame_rate'])assert.equal(r[k],s[k],mode+' '+k)
      assert.ok(Math.abs(Number(r.duration)-Number(s.duration))<0.025)
      const hashes=p=>p.packets.filter(x=>x.stream_index===i).map(x=>x.data_hash)
      if(mode==='copy'||i===1)assert.deepEqual(hashes(result),hashes(original))
      else assert.notDeepEqual(hashes(result),hashes(original))
    }
    console.log(mode, await page.locator('.result p').allTextContents(),result.streams.map(s=>[s.codec_name,s.nb_frames,s.duration]))
  }
  await page.getByLabel('目标单位').selectOption('mib')
  const amount=page.getByLabel('目标体积（MiB）')
  await amount.fill('2')
  await page.getByText('开始处理').click()
  await page.getByText('原片已达到目标，无需转码。').waitFor()
  assert.equal(await page.getByRole('link',{name:/保留原片/}).getAttribute('download'),'input.mp4')
  await amount.fill('0.001')
  await page.getByText('开始处理').click()
  await page.getByText('目标太小', {exact:false}).waitFor()
  assert.equal(await page.getByRole('link',{name:/下载 MP4/}).count(),0)

  const small=join(dir,'small.mp4')
  execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','testsrc2=size=640x360:rate=30','-t','4','-c:v','libx264','-crf','45','-bf','0',small])
  await page.locator('input[type=file]').setInputFiles(small)
  await page.locator('input[value=encode]').check()
  await page.getByText('开始处理').click()
  await page.getByText(/^变大 /).waitFor()
  assert.equal(await page.getByRole('link',{name:/保留原片/}).getAttribute('download'),'small.mp4')
  assert.equal(await page.getByRole('link',{name:/下载 MP4/}).count(),0)
  console.log('Already within target, infeasible target, and larger output recommendation passed.')
  await page.setViewportSize({width:375,height:800})
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
  for(const r of requests.filter(r=>/^https?:/.test(r.url()))){assert.equal(r.method(),'GET');assert.ok(r.url().startsWith(url))}
  console.log('Playback, packet hashes, properties, cancellation, invalid file, mobile width and request audit passed.')
}finally{await browser?.close();server.kill();await rm(dir,{recursive:true,force:true})}
