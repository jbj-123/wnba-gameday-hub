# WNBA GameDay Hub

A responsive website designed to give basketball fans one convenient place to explore WNBA team schedules, upcoming matchups, recent game results, and team information.

Users select a team and view its information through an interactive dashboard.

## Project Goals
- Display WNBA team information.
- Show upcoming games and the next scheduled matchup.
- Display recent game results and final scores.
- Provide a responsive experience on desktop and mobile devices.

## Technology Stack
- HTML, CSS, and JavaScript (front end)
- Node.js and Express (backend API)
- PostgreSQL (database)
- BALLDONTLIE API (main data source) and Sportradar WNBA API (cross-check)
- Git and GitHub

## Features
- WNBA team selection, grouped by conference
- Team dashboard with season record
- Next-game matchup display
- Recent game results with win/loss badges
- Demo mode that shows the hub as if the season were live
- Responsive design
- Loading and error states

## Planned Features
- Team cards for all 15 teams
- Season leading scorer for each team
- Converting the data build scripts to write directly to PostgreSQL

## Project Scope
The initial version focuses on team schedules, upcoming matchups, and recent results. Live play-by-play, user accounts, and other expanded features are outside the initial project scope. Player statistics such as a team's leading scorer are a possible extension, pending mentor feedback.

## Development Status
Working: the PostgreSQL database (cross-checked against a second data source), the Express API, the team dashboard, and demo mode.
In progress: team cards and player stats.

## Setup (first time on a computer)
1. Install Node.js and [Postgres.app](https://postgresapp.com), and start the Postgres server.
2. Install packages: `npm install`
3. Create the database: `createdb