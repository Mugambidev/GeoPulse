# GeoPulse

GeoPulse is a browser-based map explorer for searching places, inspecting coordinates and local weather, measuring distances, and planning routes. The user interface is vanilla JavaScript; a small Go server serves the app and keeps the OpenWeather API key off the client.

## What it does

The map fills the screen, and the panel beside it shows one tool at a time:

- **Place:** search, speak or click the map to see a place's name, weather, elevation, time zone and coordinates. Share it as a link.
- **Directions:** plan a route by car, on foot or by bike.
- **Measure:** click two points, or enter coordinates, for the straight-line distance.
- **Saved:** keep places in this browser and export them as KML (for Google Earth and QGIS), CSV or JSON.

You can also show your own location, tilt the map, and switch between light and dark or kilometres and miles.

## Not implemented yet

Saved locations stay in one browser; there are no accounts or cloud sync. Area measurement and offline support are also not implemented.

## Run locally

### Prerequisites

- Go 1.25 or newer
- A Mapbox **public** token with the required Mapbox API scopes
- An OpenWeather API key

### Configuration

Copy `.env.example` to `.env` in the project root, then add your values:

```env
MAPBOX_TOKEN=pk.your_mapbox_public_token
OPENWEATHER_KEY=your_openweather_key
```

`MAPBOX_TOKEN` is supplied to the browser because Mapbox GL JS requires a public token. Restrict that token to the production URL and the smallest set of scopes required. `OPENWEATHER_KEY` remains on the Go server and is used only by `/api/weather`.

### Start the app

```bash
go run .
```

Open [http://localhost:8080](http://localhost:8080). Set `PORT` to use a different port.

## Test

```bash
go test ./...
go vet ./...
```

## Deploy on Vercel

1. In Vercel, choose **Add New > Project** and import this repository. `vercel.json` selects the Go preset.
2. Add `MAPBOX_TOKEN` and `OPENWEATHER_KEY` under **Environment Variables**, then deploy.
3. In your Mapbox account, restrict the token to the address Vercel gives you.

After changing a variable, redeploy for it to take effect.

GitHub Pages can't run GeoPulse, because it serves files only and the map needs the Go server.

## Deploy on Render

`render.yaml` defines a Go web service. Configure `MAPBOX_TOKEN` and `OPENWEATHER_KEY` as Render secret environment variables before deploying. The server reads Render's `PORT` automatically.

## Structure

```text
main.go       Go server, public map configuration, and protected weather proxy
script.js     Map interactions and browser UI
index.html    Application markup
styles.css    Application styles
vercel.json   Vercel settings
render.yaml   Render Blueprint
```

## License

MIT © 2023 Mugambi Kinoti
