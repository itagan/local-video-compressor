import { Input, MP4, BlobSource, Conversion, Output, Mp4OutputFormat, BufferTarget, QUALITY_HIGH, canEncodeVideo } from 'mediabunny'

self.onmessage = async ({data}: MessageEvent<{file: File, copy: boolean}>) => {
  const input = new Input({formats:[MP4],source:new BlobSource(data.file)})
  try {
    const [video, ...others] = await input.getVideoTracks()
    if (!video || others.length) throw Error('请选择只有一条视频轨的普通 MP4。')
    if (await video.hasHighDynamicRange()) throw Error('此视频是 HDR。请选择 SDR 视频，以免色彩失真。')
    if (!data.copy) {
      if (!await video.canDecode()) throw Error('当前浏览器无法解码此视频，请尝试无重编码模式。')
      if (!await canEncodeVideo('avc',{width:await video.getCodedWidth(),height:await video.getCodedHeight(),quality:QUALITY_HIGH}))
        throw Error('当前浏览器无法以原尺寸编码 H.264，请使用无重编码模式或更换桌面浏览器。')
    }
    const output = new Output({format:new Mp4OutputFormat(),target:new BufferTarget()})
    const job = await Conversion.init({input,output,tags:{},
      copy:{mode:data.copy?'forced':'preferred'},
      video:data.copy?{}:{codec:'avc',quality:QUALITY_HIGH,forceTranscode:true}})
    if (!job.isValid || job.discardedTracks.length) throw Error('当前模式无法保留所有轨道，请更换文件。')
    job.onProgress = progress => postMessage({progress})
    await job.execute()
    postMessage({blob:new Blob([output.target.buffer!],{type:'video/mp4'})})
  } catch (err) {
    const message = err instanceof Error ? err.message : ''
    postMessage({error:/[\u3400-\u9fff]/.test(message)?message:'无法处理此文件。请确认它是完整、未加密的 SDR MP4，并尝试无重编码模式。'})
  } finally {
    input.dispose()
  }
}
