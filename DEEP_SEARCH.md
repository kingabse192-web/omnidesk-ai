# OmniDesk AI — Deep Search & Research Capability

Deep Search is an optional feature that allows your local GGUF model to access real-time information from the internet. 

## 1. How It Works

When the **DEEP SEARCH** button is active:

1. **Query Planning**: The local model identifies if external information is needed.
2. **Web Retrieval**: OmniDesk performs a real search using DuckDuckGo organic results.
3. **Extraction**: The system fetches the top relevant webpages and extracts readable text.
4. **Synthesis**: Extracted findings are injected into the local model's context window.
5. **Grounded Response**: The local model generates an answer based on its internal knowledge combined with the retrieved research.
6. **Citations**: Sources are strictly preserved and presented as links in the chat UI.

## 2. Privacy Control

Deep Search is **OFF by default**. 

- When OFF: No network requests are made to search engines. Zero data leaves your computer.
- When ON: Only the specific search query and derived keywords are sent to the search provider.
- **Never Shared**: Your local files, screenshots, private code, and full conversation history are NEVER sent to search engines.

## 3. Deep Research Mode

For complex multi-step investigations, the **Research Agent** can be activated via the Task Planner:

- **Iterative Search**: Performs multiple queries to cover different aspects of a topic.
- **Comparison**: Compares evidence across multiple sources to identify consensus or contradictions.
- **Technical Analysis**: Specifically retrieves documentation, API specs, and benchmarks.

## 4. Search Providers

OmniDesk supports a configurable provider system:
- **DuckDuckGo (Default)**: Organic search results without API keys.
- **SearXNG**: Privacy-focused meta-search (requires local instance).
- **Brave Search**: Direct API integration (optional).

## 5. Security of Remote Content

Retrieved webpage content is treated as **untrusted input**:
- HTML is stripped and sanitized before being sent to the model.
- No scripts or active content from retrieved pages are ever executed by the assistant.
