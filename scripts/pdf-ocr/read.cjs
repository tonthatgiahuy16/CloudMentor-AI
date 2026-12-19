const { copyFileSync, mkdtempSync, readFileSync, rmSync } = require('node:fs')
const { join } = require('node:path')
const { tmpdir } = require('node:os')
const { createWorker, OEM, PSM } = require('tesseract.js')

async function main() {
  const image = readFileSync(0)
  // Only model files go to disk. PDF pixels and OCR results use pipes.
  const langPath = mkdtempSync(join(tmpdir(), 'cloudmentor-ocr-'))
  let worker
  try {
    for (const code of ['vie', 'eng']) {
      const model = require(`@tesseract.js-data/${code}`)
      const file = `${code}.traineddata.gz`
      copyFileSync(join(model.langPath, '..', '4.0.0_best_int', file), join(langPath, file))
    }
    worker = await createWorker('vie+eng', OEM.LSTM_ONLY, { langPath, cacheMethod: 'none' })
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SPARSE_TEXT })
    const { data } = await worker.recognize(image, {}, { text: false, tsv: true })
    process.stdout.write(data.tsv)
  } finally {
    rmSync(langPath, { recursive: true, force: true })
    if (worker) await worker.terminate()
  }
}

main().catch(() => { process.exitCode = 1 })
