# Apidly API collections

Postman and Bruno collections for the Apidly REST API (https://apidly.com/api/v1, OpenAPI 3.1).
All operations are grouped in folders by tag. Auth is a bearer token read from the variable `APIDLY_API_KEY`.

## Files
- `apidly.postman_collection.json` - Postman Collection v2.1, one folder per API tag.
- `apidly.postman_environment.json` - Postman environment template (`baseUrl`, `APIDLY_API_KEY`, key left empty).
- `bruno/apidly/` - Bruno collection (open collection format) with an `Apidly` environment.
- `generate.py` - rebuilds all of the above from a saved OpenAPI document.

## Safety
- Start with a key whose scope is `read`: every request that only reads works, and anything that changes or spends is refused.
- Keep a spending limit on every key you use for launches. Limits are checked about every minute; once a limit is reached, new launches are refused.
- The first two requests in the Servers folder are dry runs (`dryRun=1`): they run every check and return a price quote, and create or charge nothing. They need a key with scope `servers`. Fill `planId`, `templateId` and `serverId` in the environment first (ids come from Plans, Templates and Servers).
- Never commit or share a key. The environment files ship with the key empty.

## Use in Postman
1. Import `apidly.postman_collection.json` (Import, drop the file).
2. Import `apidly.postman_environment.json` and select the "Apidly" environment.
3. Create an API key in the Apidly console (Settings, API keys) and paste it into the `APIDLY_API_KEY` current value.
4. Send a request, for example Servers, "Your servers, newest first".

## Use in Bruno
1. Open Collection, choose `bruno/apidly`.
2. Select the `Apidly` environment (top right) and set the secret `APIDLY_API_KEY`.
3. Run any request.

## Notes
- Request bodies contain only values that the OpenAPI schema gives as examples; where it gives none the body is `{}`, and the request description lists the body fields and which are required. See the API reference: https://apidly.com/api/v1/openapi.json
- Requests that spend money accept an `Idempotency-Key` header (included, disabled).
- Each request description states the minimum key scope (`read`, `servers`, `full`).

## Rebuild
Save the OpenAPI document (https://apidly.com/api/v1/openapi.json) to a file, then:

    python3 generate.py --spec openapi.json

The script reads only that file and makes no network calls. Python 3 standard library only.

## License
Apache-2.0, see `LICENSE`.
