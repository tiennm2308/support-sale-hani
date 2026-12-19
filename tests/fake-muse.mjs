// Fake muse-web-mcp bridge for local tests: `node tests/fake-muse.mjs --ask PROMPT` prints old history, the marker
// line the prompt asks for, then a synthetic JSON answer. Set FAKE_MUSE_DELAY_MS to simulate a slow web chat.
import {fakeVideo} from './fake-video.mjs';
const prompt = process.argv[process.argv.indexOf('--ask') + 1] || '';
const marker = (prompt.match(/exact line (\S+)/) || [])[1] || '';
await new Promise((r) => setTimeout(r, Number(process.env.FAKE_MUSE_DELAY_MS || 300)));
const last = prompt.includes('CÁC MẢNG ĐÃ LÀM') ? prompt : prompt;
console.log('(older Muse reply)');
console.log(marker);
console.log('```json\n' + fakeVideo(prompt, last) + '\n```');
