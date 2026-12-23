# Cirrus weather data

Cirrus can run without an API key or a network connection. The forecast is a saved snapshot. From lesson five, Plasma imports the compressed Sydney history into a private SQLite database. Your journal is stored separately from the observations.

## Recorded inputs

The [Open-Meteo Historical Weather API](https://open-meteo.com/en/docs/historical-weather-api) returned 7,305 consecutive days from 1 January 2006 through 31 December 2025 on 20 December 2026 at 05:50:08 UTC. We requested [Sydney at −33.8688, 151.2093](https://archive-api.open-meteo.com/v1/archive?latitude=-33.8688&longitude=151.2093&start_date=2006-01-01&end_date=2025-12-31&daily=temperature_2m_min,temperature_2m_max,rain_sum&timezone=Australia%2FSydney&models=era5). The ERA5 grid cell returned was −33.75, 151.0. This is gridded reanalysis. Individual station readings can differ. The archive uses Open-Meteo’s daily boundaries for Australia/Sydney with the returned UTC offset of +11 hours. We kept the API’s daily values, renamed the columns and saved the rows as compressed CSV.

The [Open-Meteo Forecast API](https://open-meteo.com/en/docs) returned the snapshot on 20 December 2026 at 05:50:06 UTC. Sydney’s current conditions were for 16:45 local time. `cities.json` lists the 20 requested locations. `forecast.json` keys the provider’s results by city ID and includes each location’s current conditions, 168 hourly values and seven daily forecasts. Times are local to each result. Use this fixed snapshot when comparing implementations to avoid timing the upstream API or generating load on it.

| File | SHA-256 |
| --- | --- |
| `history.csv.gz` | `c7210284d06c5a69f2aa4ec8e74f1629d106b3a7ef8f23a318d912b880d2ee1c` |
| `forecast.json` | `f4d2cddb8ff8819be4d5ab856f1284d1a74d85a7498c5a31a3f54d7e18a5d30c` |

## Attribution

Weather data by [Open-Meteo](https://open-meteo.com/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). See [API usage terms](https://open-meteo.com/en/terms) and [provider credits](https://open-meteo.com/en/licence). The capture used the free non-commercial endpoints. Data processing uses the [Open-Meteo Weather API](https://doi.org/10.5281/zenodo.7970649) and [ECMWF ERA5 hourly data](https://doi.org/10.24381/cds.adbb2d47) from the Copernicus Climate Change Service. The derived CSV and SQLite tables are local adaptations.
