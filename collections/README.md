# Apidly API collections

Postman and Bruno collections for the Apidly REST API (https://apidly.com/api/v1, OpenAPI 3.1).
All operations are grouped in folders by tag. Auth is a bearer token read from the variable `apidly_api_key`.

## Files
- `apidly.postman_collection.json` - Postman Collection v2.1, one folder per API tag.
- `apidly.postman_environment.json` - Postman environment template (`baseUrl`, `apidly_api_key`, key left empty).
- `bruno/apidly/` - Bruno collection (open collection format) with an `Apidly` environment.
- `generate.py` - rebuilds all of the above from the live OpenAPI document.

## Use in Postman
1. Import `apidly.postman_collection.json` (Import, drop the file).
2. Import `apidly.postman_environment.json`, select the "Apidly" environment.
3. Create an API key in the Apidly console (Settings, API keys) and paste it into the `apidly_api_key` current value. Do not commit or share it.
4. Send a request, for example Servers, "Your servers, newest first".

## Use in Bruno
1. Open Collection, choose `bruno/apidly`.
2. Select the `Apidly` environment (top right) and set the secret `apidly_api_key`.
3. Run any request.

## Notes
- Request bodies contain only values that the OpenAPI schema gives as examples; where it gives none the body is `{}`, and the request description lists the body fields and which are required. See the API reference for details: https://apidly.com/api/v1/openapi.json
- Requests that spend money accept an `Idempotency-Key` header (included, disabled).
- Each request description states the minimum key scope (`read`, `servers`, `full`).

## Rebuild
    python3 generate.py                      # fetches the live spec
    python3 generate.py --spec openapi.json  # or a local file
Python 3 standard library only.

## License
Apache-2.0, see `LICENSE`.
