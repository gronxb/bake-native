// Barrel re-exporting all closed-by-default Web/DOM/Element API rule modules.
export { elementRefIssues } from './element-ref-rules.ts';
export { apiEventListenerIssues } from './event-listener-rules.ts';
export { globalMemberIssues } from './member-rules.ts';
export { pageElementIssues } from './page-element-rules.ts';
export { fetchAndBodyIssues, formDataArgIssues, timerStringIssues } from './web-api-rules.ts';
