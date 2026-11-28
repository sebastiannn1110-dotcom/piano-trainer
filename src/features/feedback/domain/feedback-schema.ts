/** JSON Schema is shared with the official Responses API; no executable model actions. */
const text = {type:"string",minLength:1,maxLength:500};
const evidenceIds = {type:"array",items:{type:"string",minLength:1,maxLength:240},maxItems:6};
const statement = {
  type:"object",additionalProperties:false,
  properties:{type:{type:"string",enum:["observation","suggestion"]},text,dimension:{type:"string",enum:["notes","rhythm","keyDuration","general"]},evidenceIds},
  required:["type","text","dimension","evidenceIds"],
};
export const FEEDBACK_RESPONSE_SCHEMA = {
  type:"object",additionalProperties:false,
  properties:{
    summary:statement,
    strengths:{type:"array",items:statement,maxItems:3},
    priorities:{type:"array",items:statement,maxItems:3},
    exercise:{type:"object",additionalProperties:false,properties:{text,minutes:{type:"integer",minimum:2,maximum:10},evidenceIds},required:["text","minutes","evidenceIds"]},
    comparison:{anyOf:[statement,{type:"null"}]},
    limitations:{type:"array",items:{type:"string",minLength:1,maxLength:300},maxItems:8},
    practiceEvidenceIds:{...evidenceIds,maxItems:3},
  },
  required:["summary","strengths","priorities","exercise","comparison","limitations","practiceEvidenceIds"],
};
