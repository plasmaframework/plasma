import {renderCases} from './render.mjs'

const pairs = obj => Object.entries(obj ?? {}).sort(([a], [b]) => a.localeCompare(b, 'en'))
const output = []
for (const [group, rows] of Object.entries(renderCases)) {
  for (const {input, result, error, errors, installed, calls} of rows) {
    const {src, name, init, value, tag, custom, status, headers, nonce, type, locations, redirect, body, loop} = input
    const request = {
      frame: group === 'frames', src: src ?? '', name: name ?? null,
      status: init?.status ?? 200, statusText: init?.statusText ?? '', fields: pairs(init?.headers),
      value: value ?? null, tag: tag ?? '', custom: !!custom, headers: pairs(headers),
      nonce: nonce ?? null, type: type ?? '', locations: locations ?? [], redirect: redirect ?? 0,
      body: body ?? null, loop: !!loop, child: status ?? 0,
    }
    output.push({request, expected: {
      calls: calls.map(([method, url, headers, nonce]) => ({method, url, headers: pairs(headers), nonce})),
      error: error ?? null, errors, installed, status: result?.[0] ?? 0, reason: result?.[1] ?? '',
      headers: pairs(result?.[2]), text: result?.[3] ?? '',
    }})
  }
}
process.stdout.write(JSON.stringify(output))
