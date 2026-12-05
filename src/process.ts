import { Input, MP4, BlobSource, Conversion, Output, Mp4OutputFormat, BufferTarget, QUALITY_HIGH, canEncodeVideo } from 'mediabunny'

self.onmessage = async ({data}: MessageEvent<{file: File, copy: boolean, target?: number}>) => {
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
    const target = data.target
    const duration = target ? await input.computeDuration() : 0
    const audioTracks = target ? await input.getAudioTracks() : []
    const audioRate = (await Promise.all(audioTracks.map(async track =>
      Math.max(128000, (await track.computePacketStats(200)).averageBitrate)
    ))).reduce((sum, rate) => sum + rate, 0)
    const minimumRate = 32000
    const overhead = target ? Math.max(4096, target * 0.03) : 0
    let bitrate = target ? Math.floor((target - overhead) * 8 / duration - audioRate) : 0
    if (target && (!Number.isFinite(bitrate) || bitrate < minimumRate))
      throw Error('目标太小，无法为视频、音轨和封装留出足够空间。请提高目标体积。')

    let best: Blob | undefined
    const attempts = target ? 3 : 1
    for (let attempt = 1; attempt <= attempts; attempt++) {
      if (attempt > 1) postMessage({attempt, progress: 0})
      try {
        const output = new Output({format:new Mp4OutputFormat(),target:new BufferTarget()})
        const job = await Conversion.init({
          input, output, tags:{}, copy:{mode:data.copy?'forced':'preferred'},
          video:data.copy ? {} : {
            codec:'avc', forceTranscode:true,
            ...(target ? {bitrate} : {quality:QUALITY_HIGH}),
          },
        })
        if (!job.isValid || job.discardedTracks.length) throw Error('当前模式无法保留所有轨道，请更换文件。')
        job.onProgress = progress => postMessage({attempt, progress})
        await job.execute()
        const blob = new Blob([output.target.buffer!],{type:'video/mp4'})
        if (!best || blob.size < best.size) best = blob
        if (!target || best.size <= target || bitrate <= minimumRate) break
        bitrate = Math.max(minimumRate, Math.floor(bitrate * Math.min(0.82, target / blob.size * 0.9)))
      } catch (error) {
        if (!best) throw error
        break
      }
    }
    postMessage({blob:best})
  } catch (err) {
    const message = err instanceof Error ? err.message : ''
    postMessage({error:/[\u3400-\u9fff]/.test(message)?message:'无法处理此文件。请确认它是完整、未加密的 SDR MP4，并尝试无重编码模式。'})
  } finally {
    input.dispose()
  }
}
