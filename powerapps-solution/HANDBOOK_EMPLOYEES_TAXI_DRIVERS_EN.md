# PETRA Apron Taxi

## Quick Guide for Employees and Taxi Drivers

This guide explains the daily use of the **PETRA Apron Taxi** Power App at Zurich Airport.

## Before You Start

1. Open Power Apps on your mobile phone or in your browser.
2. Start the **PETRA Apron Taxi** app.
3. Select the appropriate view on the start screen:
   - **Employee**: Request a trip and track its status.
   - **Taxi Driver**: Sign in the taxi, keep its position up to date, accept and complete trips.
   - **Dispatch**: Monitor active taxis and trips.

> Always use Power Apps while signed in with your work account.

---

## For Employees: Requesting a Trip

### 1. Select the Pickup Zone

1. Open the **Employee** view.
2. Under **Pickup zone**, select the zone where passengers are to be collected.

### 2. Select the Destination Zone

1. Under **Destination zone**, select the requested drop-off zone.
2. The pickup and destination zones must not be the same.

### 3. Set the Number of Passengers

1. Use `+` and `-` to set the number of passengers.
2. Check that the pickup zone, destination zone and passenger count are correct.

### 4. Send the Request

1. Select **Request trip**.
2. The app creates an order number and displays the current status.

### Understanding Trip Statuses

| Status | Meaning |
|---|---|
| Pending | The trip has been created and is waiting for a taxi. |
| Taxi on the way / accepted | A taxi has accepted the trip. |
| Completed | The trip has ended. |

### Important

- Only one active trip can be displayed at a time after submitting a request.
- Inform Dispatch if the plan changes.
- Only create a request once the pickup and destination zones are confirmed.

---

## For Taxi Drivers: Signing In a Taxi

### 1. Sign In

1. Open the **Taxi Driver** view.
2. Enter your own **radio ID**, for example `T1`.
3. Select the current location or current zone.
4. Select **Sign in**.

The app then displays the radio ID, location and current occupancy.

### 2. Update the Location

1. Whenever you move to another zone, select the new position.
2. Select **Update position**.

The location must always match the actual current zone. This gives employees and Dispatch an accurate view and keeps trip allocation traceable.

---

## Accepting a Trip

1. Check the route and passenger count in the list of open trips.
2. Select **Accept** for the appropriate trip.
3. The trip is assigned to your taxi and appears as your active trip.

### Visibility Rules

- **Open trips** are visible to all signed-in taxis.
- **Accepted, arrived or in-progress trips** are visible only to the taxi they are assigned to.
- The taxi trip list displays only trips from the last **60 minutes**.

### Capacity

- Always compare the passenger count with the available seats before accepting a trip.
- Only accept a capacity warning if transport can still be guaranteed.

---

## Dropping Off Passengers and Completing a Trip

1. At the drop-off location, open the active trip.
2. In **Confirm drop-off location**, select the zone you actually reached.
3. Then select **Completed - passengers dropped off**.

This completes the trip, updates the taxi occupancy and saves the selected drop-off zone as the taxi's current location.

> Important: Do not simply accept the preselected drop-off location if it differs from your actual position. Always check the zone in the selection field and change it when necessary.

---

## Signing Out a Taxi

1. Only sign out when there is no active trip.
2. Select **Sign out** in the Taxi view.

A signed-out taxi is no longer shown as available.

---

## Dispatch: What Is Displayed?

The **Dispatch** view is intended for monitoring.

- Taxis are displayed only when they are active and their latest status or position update is from the current day.
- Trip lists display only entries from the last **60 minutes**.
- The **Passengers transported** indicator totals completed trips from the last **60 minutes**.

These time windows keep the overview current and prevent old entries from affecting day-to-day operations.

---

## If Something Does Not Work

| Situation | What to Do |
|---|---|
| Taxi is not displayed in Dispatch | Update the location; if necessary, sign out and sign in again. |
| A trip is missing | Check whether it is older than 60 minutes or has already been assigned to another taxi. |
| Wrong drop-off zone selected | Before completing the trip, select the correct zone in **Confirm drop-off location**. |
| No connection or the app is not responding | Close and reopen the app, then sign in again. Inform Dispatch if the problem continues. |
| A trip cannot be accepted | Check that the taxi is signed in and that the trip has not already been accepted. |

## Operating Rules at a Glance

1. Use the radio ID only for your own taxi.
2. Update the location every time you move to another zone.
3. Check the request before accepting it.
4. Always confirm the actual drop-off location when completing a trip.
5. Sign out at the end of your shift.