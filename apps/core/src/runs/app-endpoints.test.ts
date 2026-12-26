import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openApiEndpoints, readEndpoints } from './app-endpoints.js';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function app(files: Record<string, string>): string[] {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'emberline-endpoints-'));
  dirs.push(dir);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    writeFileSync(path.join(dir, name), text);
  }
  return readEndpoints(dir).map((e) => `${e.method} ${e.path}`);
}

describe('readEndpoints', () => {
  it('reads a .NET minimal API with its groups', () => {
    expect(
      app({
        'src/Dice/Program.cs': `
          app.MapPost("/roll", () => 1);
          app.MapGet("/roll", () => Random.Shared.Next(1, 7));
          // app.MapGet("/old", () => 1);
          var api = app.MapGroup("/api");
          var items = api.MapGroup("items");
          items.MapGet("{id:int}", (int id) => id);
          items.MapGet("/", () => 1);`,
        'tests/Dice.Tests/RollTests.cs': 'app.MapGet("/fake", () => 1);',
      }),
    ).toEqual(['GET /api/items', 'GET /roll', 'GET /api/items/{id}', 'POST /roll']);
  });

  it('reads .NET controllers, two in one file', () => {
    expect(
      app({
        'Controllers.cs': `
          [ApiController]
          [Route("api/[controller]")]
          public class TimeController : ControllerBase {
            [HttpGet] public string Now() => "";
            [HttpGet("random")] public string Random() => "";
            [HttpDelete("{id}")] public void Drop(int id) {}
            [HttpGet("/ping")] public string Ping() => "";
          }
          [Route("orders")]
          public class OrderController { [HttpPost] public void Add() {} }`,
      }),
    ).toEqual([
      'GET /api/Time',
      'GET /api/Time/random',
      'GET /ping',
      'DELETE /api/Time/{id}',
      'POST /orders',
    ]);
  });

  it('reads an Express app and its mounted router, and takes no client for one', () => {
    expect(
      app({
        'server.js': `
          const users = express.Router();
          app.use('/users', users);
          app.get('port');
          app.get('/roll', handler);
          users.get('/:id', handler);
          users.post('/', handler);
          axios.get('/not-mine');`,
        'node_modules/x/index.js': "app.get('/theirs', f);",
        'server.test.js': "app.get('/fake', f);",
      }),
    ).toEqual(['GET /roll', 'GET /users/{id}', 'POST /users']);
  });

  it('reads NestJS, FastAPI, Flask, Spring and Go', () => {
    expect(
      app({ 'a.ts': "@Controller('cats') export class Cats { @Get() a() {} @Post('new') b() {} }" }),
    ).toEqual(['GET /cats', 'POST /cats/new']);
    expect(
      app({
        'main.py':
          'r = APIRouter(prefix="/v1")\n@r.get("/items/{id}")\ndef a(): ...\n@app.get("/roll")\ndef b(): ...',
        'web.py':
          '@app.route("/form", methods=["GET", "POST"])\ndef f(): ...\n@app.route("/u/<int:id>")\ndef u(): ...',
      }),
    ).toEqual(['GET /form', 'GET /roll', 'GET /u/{id}', 'GET /v1/items/{id}', 'POST /form']);
    expect(
      app({
        'src/A.java':
          '@RestController\n@RequestMapping("/api")\npublic class A {\n@GetMapping("/time") String t() {}\n@PostMapping void p() {}\n}',
      }),
    ).toEqual(['GET /api/time', 'POST /api']);
    expect(app({ 'main.go': 'mux.HandleFunc("GET /roll", f)\nr.POST("/x", g)' })).toEqual([
      'GET /roll',
      'POST /x',
    ]);
  });

  it('finds none in an app of pages, and in a folder that is not there', () => {
    expect(app({ 'src/main.tsx': 'createRoot(document.body)', 'index.html': '<p>' })).toEqual([]);
    expect(readEndpoints('/nowhere/at/all')).toEqual([]);
  });
});

describe('openApiEndpoints', () => {
  it('reads the paths, and says when a text is no such document', () => {
    expect(
      openApiEndpoints(JSON.stringify({ paths: { '/b': { post: {}, parameters: [] }, '/a': { get: {} } } })),
    ).toEqual([
      { method: 'GET', path: '/a' },
      { method: 'POST', path: '/b' },
    ]);
    expect(openApiEndpoints('<!doctype html>')).toBeNull();
    expect(openApiEndpoints('{}')).toBeNull();
  });
});
