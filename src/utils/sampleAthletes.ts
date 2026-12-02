import type { BulkAthleteInput } from '../types';

function dobForAge(yearsOld: number, month = 3, day = 15): string {
  const year = new Date().getFullYear() - yearsOld;
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function getSampleAthletes(): BulkAthleteInput[] {
  return [
    // Senior Male (18+, 63.5–66.8 kg -> Senior Male Kata + Senior Male Kumite -67kg)
    {
      name: 'Kenji Takahashi',
      dob: dobForAge(22, 2, 14),
      gender: 'Male',
      weight: 65.4,
      dojo: 'Shotokan Osaka',
      discipline: 'Both',
    },
    {
      name: 'Ren Kobayashi',
      dob: dobForAge(21, 4, 22),
      gender: 'Male',
      weight: 66.2,
      dojo: 'Kyokushin Tokyo',
      discipline: 'Both',
    },
    {
      name: 'Daiki Watanabe',
      dob: dobForAge(23, 6, 9),
      gender: 'Male',
      weight: 64.0,
      dojo: 'Goju-Ryu Kyoto',
      discipline: 'Both',
    },
    {
      name: 'Haruto Sato',
      dob: dobForAge(20, 8, 18),
      gender: 'Male',
      weight: 63.5,
      dojo: 'Shito-Ryu Nagoya',
      discipline: 'Both',
    },
    {
      name: 'Yuto Nakamura',
      dob: dobForAge(24, 1, 27),
      gender: 'Male',
      weight: 66.8,
      dojo: 'Wado-Ryu Yokohama',
      discipline: 'Both',
    },
    {
      name: 'Sota Yamamoto',
      dob: dobForAge(22, 9, 5),
      gender: 'Male',
      weight: 65.0,
      dojo: 'Budokan Fukuoka',
      discipline: 'Both',
    },
    {
      name: 'Kaito Yoshida',
      dob: dobForAge(21, 11, 12),
      gender: 'Male',
      weight: 64.5,
      dojo: 'Shotokan Osaka',
      discipline: 'Kumite',
    },
    {
      name: 'Riku Tanaka',
      dob: dobForAge(25, 5, 30),
      gender: 'Male',
      weight: 66.0,
      dojo: 'Goju-Ryu Kyoto',
      discipline: 'Kata',
    },

    // Junior Female (16–17, 54.9–58.1 kg -> Junior Female Kata + Junior Female Kumite -59kg)
    {
      name: 'Aoi Fujimoto',
      dob: dobForAge(17, 2, 19),
      gender: 'Female',
      weight: 56.2,
      dojo: 'Shotokan Osaka',
      discipline: 'Both',
    },
    {
      name: 'Hina Matsumoto',
      dob: dobForAge(17, 5, 11),
      gender: 'Female',
      weight: 57.8,
      dojo: 'Kyokushin Tokyo',
      discipline: 'Both',
    },
    {
      name: 'Sakura Inoue',
      dob: dobForAge(17, 7, 24),
      gender: 'Female',
      weight: 55.4,
      dojo: 'Goju-Ryu Kyoto',
      discipline: 'Both',
    },
    {
      name: 'Mei Kimura',
      dob: dobForAge(17, 9, 8),
      gender: 'Female',
      weight: 58.1,
      dojo: 'Shito-Ryu Nagoya',
      discipline: 'Both',
    },
    {
      name: 'Yuna Hayashi',
      dob: dobForAge(17, 3, 28),
      gender: 'Female',
      weight: 54.9,
      dojo: 'Wado-Ryu Yokohama',
      discipline: 'Kata',
    },
    {
      name: 'Koharu Shimizu',
      dob: dobForAge(17, 10, 16),
      gender: 'Female',
      weight: 57.0,
      dojo: 'Budokan Fukuoka',
      discipline: 'Kumite',
    },

    // Cadet Male (14–15, 53.6–56.7 kg -> Cadet Male Kata + Cadet Male Kumite -57kg)
    {
      name: 'Toma Mori',
      dob: dobForAge(15, 1, 20),
      gender: 'Male',
      weight: 55.3,
      dojo: 'Shotokan Osaka',
      discipline: 'Both',
    },
    {
      name: 'Asahi Ikeda',
      dob: dobForAge(15, 4, 7),
      gender: 'Male',
      weight: 56.4,
      dojo: 'Kyokushin Tokyo',
      discipline: 'Both',
    },
    {
      name: 'Minato Hashimoto',
      dob: dobForAge(15, 6, 25),
      gender: 'Male',
      weight: 54.1,
      dojo: 'Goju-Ryu Kyoto',
      discipline: 'Both',
    },
    {
      name: 'Hinata Ishikawa',
      dob: dobForAge(15, 8, 13),
      gender: 'Male',
      weight: 55.9,
      dojo: 'Shito-Ryu Nagoya',
      discipline: 'Both',
    },
    {
      name: 'Sora Ogawa',
      dob: dobForAge(15, 11, 2),
      gender: 'Male',
      weight: 53.6,
      dojo: 'Wado-Ryu Yokohama',
      discipline: 'Kata',
    },
    {
      name: 'Itsuki Maeda',
      dob: dobForAge(15, 2, 26),
      gender: 'Male',
      weight: 56.7,
      dojo: 'Budokan Fukuoka',
      discipline: 'Kumite',
    },
  ];
}
