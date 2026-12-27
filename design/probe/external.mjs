import {pathToFileURL} from 'node:url'
import {isAbsolute, join} from 'node:path'

export function inquiryURL(file) {
  const root = process.env.INQUIRY_PLUGIN_DIR
  if (!root || !isAbsolute(root)) throw Error('请设置 INQUIRY_PLUGIN_DIR 指向问学仓库绝对路径')
  return pathToFileURL(join(root, file))
}
