import type { FeedbackConfiguration } from "../domain/feedback-contract";
export const DEFAULT_FEEDBACK_MODEL = "gpt-6-luna";
// Models are chosen only by the server operator, never by request bodies.
const MODELS = new Set([DEFAULT_FEEDBACK_MODEL,"gpt-6.1-terra"]);
function integer(name:string,fallback:number,min:number,max:number){const raw=process.env[name];if(!raw)return fallback;const n=Number(raw);return Number.isInteger(n)&&n>=min&&n<=max?n:fallback;}
export function feedbackConfiguration():FeedbackConfiguration {
  const chosen=process.env.OPENAI_FEEDBACK_MODEL?.trim() || DEFAULT_FEEDBACK_MODEL;
  return {configured:Boolean(process.env.OPENAI_API_KEY?.trim())&&MODELS.has(chosen),model:MODELS.has(chosen)?chosen:DEFAULT_FEEDBACK_MODEL,limits:{
    inputBytes:integer("OPENAI_FEEDBACK_MAX_INPUT_BYTES",65536,4096,131072),outputTokens:integer("OPENAI_FEEDBACK_MAX_OUTPUT_TOKENS",1800,400,3000),
    timeoutMs:integer("OPENAI_FEEDBACK_TIMEOUT_MS",30000,1000,45000),requestsPerMinute:integer("OPENAI_FEEDBACK_PER_MINUTE",4,1,10),requestsPerHour:integer("OPENAI_FEEDBACK_PER_HOUR",20,1,60),concurrency:integer("OPENAI_FEEDBACK_CONCURRENCY",1,1,2),
  }};
}
