import { describe, expect, it } from 'vitest';
import { parseFile } from '../FileUploadService.js';

describe('FileUploadService', () => {
  it('导入模块后解析纯文本不依赖 PDF 解析器启动', async () => {
    const result = await parseFile(
      Buffer.from('太虚境启动验证'),
      'text/plain',
      'startup-check.txt',
    );

    expect(result).toMatchObject({
      title: 'startup-check',
      content: '太虚境启动验证',
      source_type: 'txt',
      source_name: 'startup-check.txt',
    });
  });
});
