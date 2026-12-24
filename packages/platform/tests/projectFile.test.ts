import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultProject } from '../src/timeline';
import {
  PROJECT_FILE_FORMAT,
  PROJECT_FILE_VERSION,
  parseProjectFile,
  serializeProjectFile,
} from '../src/projectFile';

test('serializeProjectFile writes a versioned JSON envelope that round-trips', () => {
  const project = createDefaultProject();
  project.name = '交付测试';
  project.assets = [
    {
      id: 'asset_1',
      kind: 'video',
      name: 'a.mp4',
      path: 'C:/media/a.mp4',
      ext: 'mp4',
      duration: 5,
      hasAudio: true,
      size: 10,
      addedAt: 1,
    },
  ];
  project.clips = [
    {
      id: 'clip_1',
      assetId: 'asset_1',
      trackId: 'track-video',
      start: 0,
      duration: 5,
      sourceStart: 0,
      speed: 1,
      volume: 1,
      fit: 'contain',
    },
  ];
  const text = serializeProjectFile(project, { appVersion: '2.0.0', exportedAt: '2026-01-01T00:00:00.000Z' });
  const raw = JSON.parse(text);
  assert.equal(raw.format, PROJECT_FILE_FORMAT);
  assert.equal(raw.formatVersion, PROJECT_FILE_VERSION);
  assert.equal(raw.appVersion, '2.0.0');
  assert.equal(raw.exportedAt, '2026-01-01T00:00:00.000Z');
  assert.equal(raw.project.name, '交付测试');
  const parsed = parseProjectFile(text);
  assert.equal(parsed.name, '交付测试');
  assert.equal(parsed.assets[0].path, 'C:/media/a.mp4');
  assert.equal(parsed.clips.length, 1);
});

test('parseProjectFile accepts raw project.json payloads', () => {
  const project = createDefaultProject();
  project.name = '原始工程';
  const parsed = parseProjectFile(JSON.stringify(project));
  assert.equal(parsed.name, '原始工程');
});

test('parseProjectFile rejects invalid, mismatched or newer files', () => {
  assert.throws(() => parseProjectFile('{bad json'), /不是有效的 JSON/);
  assert.throws(() => parseProjectFile('[]'), /内容无效/);
  assert.throws(() => parseProjectFile(JSON.stringify({ format: 'other', formatVersion: 1, project: {} })), /格式不匹配/);
  assert.throws(
    () => parseProjectFile(JSON.stringify({ format: PROJECT_FILE_FORMAT, formatVersion: 2, project: {} })),
    /不支持的项目文件版本/,
  );
  assert.throws(
    () => parseProjectFile(JSON.stringify({ format: PROJECT_FILE_FORMAT, formatVersion: 1 })),
    /缺少有效的项目数据/,
  );
});
