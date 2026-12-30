export interface TestServer {
  baseUrl: string
  close(): Promise<void>
}
export function createTestServer(handler: (request: Request) => Response | Promise<Response>): Promise<TestServer>

export {}
