import { loadRuntimeConfig } from '../src/config';

describe('Config', () => {
  const originalEnv = process.env;
  const mockFs = {
    existsSync: jest.fn(),
    readFileSync: jest.fn()
  };

  beforeEach(() => {
    jest.resetModules();
    jest.resetAllMocks();
    process.env = { ...originalEnv };
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it('should load default config if no path provided and no json exists', () => {
    mockFs.existsSync.mockReturnValue(false);

    // SAFETY: Testing mock
    const config = loadRuntimeConfig(undefined, mockFs as any);
    expect(config.defaultTemperature).toBe(0.2);
    expect(config.evaluatorEndpoint.modelName).toBe('gpt-4o-mini');
  });

  it('should override with env vars', () => {
    mockFs.existsSync.mockReturnValue(false);
    process.env.TARGET_API_KEY = 'test-key';
    process.env.TARGET_BASE_URL = 'http://localhost:11434/v1';

    // SAFETY: Testing mock
    const config = loadRuntimeConfig(undefined, mockFs as any);
    expect(config.targetEndpoint.apiKey).toBe('test-key');
    expect(config.targetEndpoint.baseUrl).toBe('http://localhost:11434/v1');
  });

  it('should load config from file if it exists', () => {
    mockFs.existsSync.mockReturnValue(true);
    mockFs.readFileSync.mockReturnValue(JSON.stringify({
      evaluatorEndpoint: {
        modelName: 'custom-model'
      }
    }));

    // SAFETY: Testing mock
    const config = loadRuntimeConfig('./custom.json', mockFs as any);
    expect(config.evaluatorEndpoint.modelName).toBe('custom-model');
  });
});
