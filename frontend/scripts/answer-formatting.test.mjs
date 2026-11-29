import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatAnswerBlocks } from '../src/components/rag/answerFormatting.js';

const original = blocks => blocks.map(block => block.type === 'paragraph' ? block.text : block.items.map(item => item.text).join('')).join('');
const lists = text => formatAnswerBlocks(text).filter(block => block.type === 'ordered');

test('Numbered lines become one ordered list without changing characters or numbering', () => {
  const text = '3. Kiểm tra kết nối.\r\n4. Thử lại.\r\n5. Liên hệ IT.';
  const blocks = formatAnswerBlocks(text);
  assert.equal(original(blocks), text);
  assert.deepEqual(blocks[0].items.map(item => item.value), [3, 4, 5]);
});
test('Explicit inline numbered steps and Vietnamese step labels each get their own item', () => {
  for (const text of ['1. Kiểm tra nguồn. 2. Kiểm tra giấy. 3. Thử lại.', 'Các bước: 1) Kiểm tra. 2) Thử lại.', 'Bước 1: Kiểm tra. Bước 2: Thử lại.']) {
    const blocks = formatAnswerBlocks(text);
    assert.equal(original(blocks), text);
    assert.ok(lists(text)[0].items.length >= 2);
  }
});
test('Paragraphs, blank lines and line endings survive; prose is never turned into invented steps', () => {
  const text = 'Kiểm tra kết nối. Thử lại nếu kết nối đã ổn.\n\nNếu vẫn lỗi, liên hệ IT.\nDòng tiếp theo.\n';
  const blocks = formatAnswerBlocks(text);
  assert.equal(blocks.length, 2); assert.ok(blocks.every(block => block.type === 'paragraph'));
  assert.equal(original(blocks), text);
});
test('IP addresses, versions, URLs, quantities and inline code remain ordinary text', () => {
  for (const text of ['IP 192.168.1.1, phiên bản 2.5.1, số 1.25.', 'Có 1. mục kiểm tra và 2. mục khác.', 'https://example.invalid/1.2?q=3.4', '`1. lệnh 2. tham số`']) {
    assert.equal(lists(text).length, 0); assert.equal(original(formatAnswerBlocks(text)), text);
  }
});
test('Fenced text and HTML-like payloads are preserved literally', () => {
  const text = '```html\n1. <img src=x onerror="alert(1)">\n2. <script>alert(1)</script>\n```\n\n<svg onload="alert(1)"> & < > " \' [x](javascript:alert(1))';
  assert.equal(lists(text).length, 0); assert.equal(original(formatAnswerBlocks(text)), text);
});
test('Bullets and discontinuous numbering are retained instead of renumbered', () => {
  const text = '- Mục đầu.\n- Mục sau.\n\n1. Một bước.\n3. Một bước khác.';
  const blocks = formatAnswerBlocks(text);
  assert.equal(blocks[0].type, 'unordered');
  assert.deepEqual(lists(text).flatMap(block => block.items.map(item => item.value)), [1, 3]);
  assert.equal(original(blocks), text);
});
test('Long text, Unicode, empty input and whitespace retain all original characters', () => {
  for (const text of ['', '  \r\n\r\n ', '1. ' + 'Tiếng Việt 😀 '.repeat(500) + '\n2. ' + 'x'.repeat(2000), '\n\nBước 1: Á và Á.\n\nBước 2: Kết thúc.\n']) {
    assert.equal(original(formatAnswerBlocks(text)), text);
  }
});
