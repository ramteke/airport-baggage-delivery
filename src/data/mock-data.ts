import type { AvailabilityData } from "../domain/models.js";

/** Demonstration data only; replace with operational sources in later milestones. */
export const mockAvailabilityData: AvailabilityData = {
  hotels: [
    {
      id: "hotel-sakura",
      name: "Sakura Hotel",
      timeZone: "Asia/Tokyo",
      sameDayCutoffLocalTime: "09:00",
    },
  ],
  airports: [
    {
      code: "HND",
      name: "Haneda Airport",
      timeZone: "Asia/Tokyo",
      terminals: ["1", "2", "3"],
    },
    {
      code: "NRT",
      name: "Narita International Airport",
      timeZone: "Asia/Tokyo",
      terminals: ["1", "2", "3"],
    },
  ],
  routes: [
    {
      id: "route-sakura-hnd-t3",
      hotelId: "hotel-sakura",
      airportCode: "HND",
      terminal: "3",
      pickupWindowStartLocalTime: "10:00",
      pickupWindowEndLocalTime: "11:00",
      transitMinutes: 360,
      remainingBagCapacity: 8,
      maxBagCount: 4,
      maxTotalWeightKg: 80,
      minimumFlightBufferMinutes: 120,
      pricePerBag: 2500,
      currency: "JPY",
    },
    {
      id: "route-sakura-nrt-t1",
      hotelId: "hotel-sakura",
      airportCode: "NRT",
      terminal: "1",
      pickupWindowStartLocalTime: "10:00",
      pickupWindowEndLocalTime: "11:00",
      transitMinutes: 420,
      remainingBagCapacity: 0,
      maxBagCount: 4,
      maxTotalWeightKg: 80,
      minimumFlightBufferMinutes: 120,
      pricePerBag: 3500,
      currency: "JPY",
    },
  ],
};
