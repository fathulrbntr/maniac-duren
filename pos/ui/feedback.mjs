// Update the tone with every message so a retry never inherits the previous result.
export function setFeedback(node, message, tone = "neutral") {
  node.dataset.feedback = tone;
  node.textContent = message;
}
