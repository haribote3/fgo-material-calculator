import { runReviewWork, type ReviewWork } from './review-work.js';

self.onmessage = ({data}: MessageEvent<ReviewWork>) => {
  try { self.postMessage(runReviewWork(data)); }
  catch { self.postMessage(null); }
};
