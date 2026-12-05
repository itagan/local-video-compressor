<script setup lang="ts">
import {computed,ref,onBeforeUnmount} from 'vue'
const file=ref<File>(), picker=ref<HTMLInputElement>(), mode=ref('encode'), busy=ref(false), drag=ref(false)
const src=ref(''), result=ref(''), size=ref(0), progress=ref(0), status=ref('')
const unit=ref('mib'), amount=ref<number|string>(''), reduction=ref(50)
const attempt=ref(1), targetUsed=ref<number>(), originalOnly=ref(false)
const target=computed(()=>{
  const n=Number(unit.value==='mib'?amount.value:reduction.value)
  if(!file.value || !Number.isFinite(n) || n<=0 || (unit.value==='percent' && n>=100))return 0
  return Math.floor(unit.value==='mib'?n*1048576:file.value.size*(100-n)/100)
})
const overTarget=computed(()=>targetUsed.value!==undefined && size.value>targetUsed.value)
const keepOriginal=computed(()=>originalOnly.value || overTarget.value || size.value>=(file.value?.size??0))
let worker:Worker|undefined
const encoding='VideoEncoder' in window && 'VideoDecoder' in window
const bytes=(n:number)=>n<1048576?(n/1024).toFixed(1)+' KiB':(n/1048576).toFixed(2)+' MiB'
const saving=computed(()=>file.value?100*(1-size.value/file.value.size):0)
function clearResult(){URL.revokeObjectURL(result.value);result.value='';status.value='';targetUsed.value=undefined;originalOnly.value=false}
function select(f?:File){
  if(!f || busy.value)return
  clearResult();URL.revokeObjectURL(src.value);src.value='';file.value=undefined
  if(!/\.mp4$/i.test(f.name)||!f.size||f.size>512*1024**2){status.value='请选择非空的 SDR MP4 文件，大小上限为 512 MiB。';return}
  file.value=f;src.value=URL.createObjectURL(f)
}
function stop(){worker?.terminate();worker=undefined;busy.value=false}
function start(){
  if(!file.value||busy.value)return
  clearResult()
  if(mode.value==='target'){
    if(!target.value || !Number.isSafeInteger(target.value)){
      status.value='请输入有效的目标体积或缩减比例。'
      return
    }
    targetUsed.value=target.value
    if(file.value.size<=target.value){
      originalOnly.value=true
      status.value='原片已达到目标，无需转码。'
      return
    }
  }
  progress.value=0;attempt.value=1;busy.value=true
  try {
    worker=new Worker(new URL('./process.ts',import.meta.url),{type:'module'})
    worker.onmessage=({data})=>{
      if(data.progress!==undefined){attempt.value=data.attempt;progress.value=Math.min(99,Math.round(data.progress*100));return}
      if(data.blob){size.value=data.blob.size;result.value=URL.createObjectURL(data.blob)}
      else status.value=data.error
      stop()
    }
    worker.onerror=()=>{stop();status.value='处理失败，内存可能不足，请尝试较小文件。'}
    worker.postMessage({file:file.value,copy:mode.value==='copy',target:targetUsed.value})
  }catch{stop();status.value='无法启动本地处理，请使用新版桌面浏览器。'}
}
function cancel(){stop();status.value='已取消，可以重新开始。'}
onBeforeUnmount(()=>{stop();clearResult();URL.revokeObjectURL(src.value)})
</script>
<template>
<header><div class="brand"><span class="logo">▤</span> 帧匣</div><span class="local">●　本地处理</span></header>
<main><h1>视频压缩工作台</h1><p class="intro">保留原始尺寸与帧率，在你的设备上减小视频体积。</p>
<div class="grid"><section><h2>视频文件</h2>
<input ref="picker" type="file" accept=".mp4,video/mp4" hidden @change="select(picker?.files?.[0]); if(picker) picker.value=''">
<button class="drop" :class="{drag}" :disabled="busy" @dragover.prevent="drag=true" @dragleave="drag=false" @drop.prevent="drag=false;select($event.dataTransfer?.files[0])" @click="picker?.click()">
<span class="film" aria-hidden="true">▶</span><strong>{{file?file.name:'选择或拖入视频'}}</strong><small>{{file?bytes(file.size)+' · 点击更换':'SDR MP4　·　最大 512 MiB'}}</small></button>
<video v-if="src" :src="src" controls playsinline aria-label="原片预览"></video>
</section><section><h2>处理设置</h2>
<fieldset :disabled="busy"><legend>输出模式</legend>
<label v-for="option in [['encode','高画质压缩','H.264 重新编码，可能损失少量细节。'],['target','目标体积','优先达到指定大小。目标越小，可保留的画质越少。'],['copy','无重编码','复制音视频数据，只换封装通常不会变小。']]" :key="option[0]"><input v-model="mode" type="radio" :value="option[0]" @change="clearResult"><span><b>{{option[1]}}</b><small>{{option[2]}}</small></span></label>
<div v-if="mode==='target'" class="target-fields">
  <label>目标单位 <select v-model="unit" @change="clearResult"><option value="mib">MiB</option><option value="percent">较原片减少</option></select></label>
  <label v-if="unit==='mib'">目标体积（MiB） <input v-model="amount" type="number" min="0" step="any" @input="clearResult"></label>
  <label v-else>减少比例 <select v-model.number="reduction" @change="clearResult"><option v-for="n in [10,25,50,75,90]" :key="n" :value="n">{{n}}%</option></select></label>
  <small v-if="target && unit==='percent'">目标 {{bytes(target)}}</small>
</div></fieldset>
<p v-if="!encoding">当前浏览器缺少 WebCodecs 编解码接口，可选择无重编码。</p>
<button v-if="!busy" class="action" :disabled="!file||(!encoding && (mode==='encode' || (mode==='target' && target>0 && target<file.size)))" @click="start">开始处理　→</button>
<template v-else><p v-if="attempt>1" role="status">正在降低码率重试（第 {{attempt}} 次）</p><progress :value="progress" max="100"></progress><button class="action" @click="cancel">取消处理　{{progress}}%</button></template>
<p v-if="status" role="status">{{status}}</p></section></div>
<section v-if="file && (result || originalOnly)" class="result">
<h2>{{originalOnly?'保留原片':'处理结果'}}</h2>
<p v-if="targetUsed">目标 {{bytes(targetUsed)}}（{{targetUsed.toLocaleString('zh-CN')}} 字节）</p>
<template v-if="result">
<p>原片 {{bytes(file.size)}} → 成品 <b>{{bytes(size)}}</b>（{{size.toLocaleString('zh-CN')}} 字节）</p>
<p>{{saving>0?'缩小 '+saving.toFixed(1)+'%':saving<0?'变大 '+(-saving).toFixed(1)+'%':'体积持平'}}<span v-if="size!==file.size">（{{Math.abs(size-file.size).toLocaleString('zh-CN')}} 字节）</span></p>
<p v-if="overTarget">成品超出目标 {{(size-targetUsed!).toLocaleString('zh-CN')}} 字节。可提高目标体积再试，或保留原片。</p>
<p v-else-if="keepOriginal">体积未减小，建议保留原片。</p>
<p v-else-if="targetUsed">已达到目标体积。</p>
<video :src="result" controls playsinline aria-label="结果预览"></video>
</template>
<a v-if="keepOriginal" class="action" :href="src" :download="file.name">保留原片 ↓</a>
<a v-else class="action" :href="result" :download="file.name.replace(/\.mp4$/i,'')+'-'+mode+'.mp4'">下载 MP4 ↓</a>
</section>
<footer>视频仅在本机处理，无需上传。<details><summary>隐私与兼容性</summary><p>网页只加载本站静态资源，无分析脚本。关闭页面后会释放处理数据。托管服务可能记录普通页面访问。建议使用桌面 Chromium；实际编码能力取决于浏览器和设备。仅支持普通 SDR MP4，内存不足时请使用较小文件。</p></details></footer></main>
</template>
