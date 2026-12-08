const BOROUGH_HOUSING_COURTS: Record<string, { courtName: string; address: string }> = {
  "36005": {
    courtName: "Bronx Housing Court",
    address: "1118 Grand Concourse, Bronx, NY 10456",
  },
  "36047": {
    courtName: "Brooklyn Housing Court",
    address: "141 Livingston St, Brooklyn, NY 11201",
  },
  "36061": {
    courtName: "Manhattan Housing Court",
    address: "111 Centre St, New York, NY 10013",
  },
  "36081": {
    courtName: "Queens Housing Court",
    address: "89-17 Sutphin Blvd, Jamaica, NY 11435",
  },
  "36085": {
    courtName: "Staten Island Housing Court",
    address: "927 Castleton Ave, Staten Island, NY 10310",
  },
};

export function getHousingCourtTransitUrl(
  lat: number,
  lng: number,
  geoid: string
): { courtName: string; url: string } {
  const countyPrefix = (geoid || "").trim().slice(0, 5);
  const court = BOROUGH_HOUSING_COURTS[countyPrefix] || BOROUGH_HOUSING_COURTS["36005"];
  const url =
    `https://www.google.com/maps/dir/?api=1` +
    `&origin=${encodeURIComponent(`${lat},${lng}`)}` +
    `&destination=${encodeURIComponent(court.address)}` +
    `&travelmode=transit`;

  return {
    courtName: court.courtName,
    url,
  };
}
