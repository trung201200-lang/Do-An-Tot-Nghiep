const config = require('./generationConfig');
const { createOllamaClient, readOllamaConfig } = require('./ollamaClient');
const { RagError } = require('./generationSafety');

// Backend configuration only. Never take provider/model/URL from an HTTP body.
function createGenerationProvider({ name = process.env.RAG_PROVIDER, ollamaFactory = createOllamaClient } = {}) {
  const selected = name === undefined ? config.DEFAULT_PROVIDER : name;
  if (selected !== 'ollama') {
    throw new RagError('GENERATION_PROVIDER_CONFIGURATION', 503, 'Provider generation không hợp lệ.');
  }
  const settings = readOllamaConfig();
  let client;
  return Object.freeze({
    name: selected,
    model: settings.model,
    async generate(prompt) {
      // Retrieval fallback never initializes or calls the HTTP adapter.
      if (!client) client = ollamaFactory({ settings });
      return client.generate(prompt);
    },
  });
}

function validateProvider(provider) {
  if (!provider || provider.name !== 'ollama'
      || typeof provider.model !== 'string' || !provider.model.trim()
      || typeof provider.generate !== 'function') {
    throw new RagError('GENERATION_PROVIDER_CONFIGURATION', 503, 'Adapter generation không hợp lệ.');
  }
  return provider;
}

module.exports = { createGenerationProvider, validateProvider };
