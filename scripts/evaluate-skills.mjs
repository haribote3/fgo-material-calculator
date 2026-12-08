import { readFile } from 'node:fs/promises';
import {
  compareSkillScreens, parseAnswerSheet, parseRecognitionReport,
} from '../dist/verification-core.js';

const [reportFile, truthFile] = process.argv.slice(2);
if (process.argv.length !== 4) {
  console.error('Usage: npm run evaluate:readings -- <results.json> <answers.json>');
  process.exitCode = 1;
} else {
  try {
    const files = await Promise.all([reportFile, truthFile].map(path => readFile(path, 'utf8')));
    const [report, truth] = files.map(file => JSON.parse(file));
    console.log(JSON.stringify(compareSkillScreens(parseRecognitionReport(report), parseAnswerSheet(truth)), null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
