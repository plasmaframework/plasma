// Shared date inputs. Compare the wire values and the millisecond
// instants separately. Zone-free clocks use the project's UTC baseline.
process.env.TZ='UTC'
export const dates=[
  'Wed, 21 Oct 2015 07:28:00 GMT','Wednesday, 21-Oct-15 07:28:00 GMT','Wed Oct 21 07:28:00 2015',
  'Sat, 01 Jan 2000 00:00:00 GMT','Sun, 06 Nov 1994 08:49:37 GMT','Sunday, 06-Nov-94 08:49:37 GMT',
  'Sun Nov  6 08:49:37 1994','21 Oct 2015 07:28:00 UTC','october 21, 2015 7:28 am',
  'Oct 21 2015 7:28:00 PM','21 Oct 2015','2015 Oct 21','Oct 2015','October 21','21-OCT-15',
  '2015/10/21','10/21/2015','10-21-15','2015-10-1','2015/10/21 07:28:00','2015.10.21',
  '10/21/2015 7:28:00 AM','10/21/2015 12:00:00 PM','10/21/2015 12:00:00 AM','1/1/49','1/1/50',
  '2015-10-21T07:28:00.123Z','2015-10-21T07:28:00.00000004Z','2015-10-21T07:27:59.999Z',
  '2015-10-21 07:28:00.123','2015-10-21T07:28Z','2015-10-21T18:28:00+11:00','2015-10-20T21:58:00-0930',
  '2015-10-21t07:28:00z','2015-10-21Z','2015-10','2015','0000','0001','0001-12-31',
  '1969-12-31T23:59:59.999Z','1969-12-31T23:59:59.001Z','1970-01-01T00:00:00Z',
  '1999-12-31T24:00:00Z','2000-02-29','1900-02-29','2100-02-29','2023-04-31','2023-04-32',
  '2015-13-01','2015-10-00','2015-10-21T24:00:00.001Z','2015-10-21T07:60Z','2015-10-21T07:28:60Z',
  '2015-10-21T07:28+25:00','2015-10-21T07:28:00+00:61','2015-10-21T07:28:00.Z',
  'Wed, 21 Oct 2015 07:28:00.123 GMT','Wed, 21 Oct 2015 07:28:00 GMT (UTC)',
  '21 Oct 2015 07:28:00 +0000','21 Oct 2015 18:28:00 +1100','20 Oct 2015 21:58:00 -09:30',
  '21 Oct 2015 18:28:00 GMT+1100','Wed, 21 Oct 2015 07:28 GMT','October 21 2015 07:28:00',
  '0','1','2','12','13','31','32','49','50','68','99','100','999','-1','+2','-000001-01-01',
  '+010000-01-01','+275760-09-13T00:00:00Z','+275760-09-13T00:00:00.001Z',
  '-271821-04-20T00:00:00Z','-271821-04-19T23:59:59.999Z','8640000000000000','-8640000000000001',
  'never','not-a-date','invalid','Infinity','NaN','yesterday','Fri, 00 Jan 1970 00:00:00 GMT',
  'Fri, 32 Jan 1970 00:00:00 GMT','Fri, 01 Foo 1970 00:00:00 GMT','21/10/2015','10/21/2015 13:20 PM',
  ...['UTC','GMT','EST','EDT','CST','CDT','MST','MDT','PST','PDT','AEST','XYZ'].map(tz=>'Wed, 21 Oct 2015 07:28:00 '+tz),
  ...['00','01','49','50','68','69','70','99','0001','0099','1900','1969'].map(y=>'1 Jan '+y+' 00:00:00 GMT')
]
// Legacy HTTP clocks, named zones and obsolete RFC comments come from real
// server parsing paths. Exercise the same inputs across all four consumers.
for(const clock of ['7:8','7:8:9','07:28','07:28:00.123456','07:28:00','24:00:00']){
  for(const zone of ['GMT','UTC','Z','UT','+11','-9','+0530','-08:30','GMT+5:30','UTC-2','+25:00','-1260']){
    dates.push('21 Oct 2015 '+clock+' '+zone)
  }
}
for(const prefix of ['Wed, 21 Oct 2015 ','2015/10/21 ','2015-10-21 ']){
  for(const time of ['7:28GMT','07:28:00Z','18:28:00+1100','07:28:00GMT+00:00','07:28:00 (UTC) GMT','07:28:00 GMT (time (UTC))','7:28pm','00:12 PM','07:28.1','7:28:00.','13:28:00 AM','00:28:00 AM','24:01:00','24:00:00.0001','07:28:61','07:28:00 WET','13:00:00 -5:99']){
    dates.push(prefix+time)
  }
}
dates.push(...[
  'Wed (local), 21 Oct 2015 07:28 GMT','(x) Wed, 21 (x) Oct (x) 2015 07:28 GMT',
  'GMT Oct 21 07:28:00 2015','Wed Oct 21 07:28:00 GMT 2015','Oct 21st 2015','21Oct2015',
  '21-OCT-2015 07:28:00 UTC','21 October 15 7:28:00 pm GMT','January, 1970','01 Jan 0000',
  '00 Jan 2000','00 Jan 01','99 Jan 02','2015-10-21 07:28:00 (not closed',
  '2015-10-21 07:28:00 (x) (y)','Oct 21 7:28 pm 2015','2015/10/21 -0700','2015/10/21 GMT-0700',
  '0/1/1','0021-10-11Z','0000-01-01Z','0015-10-11 07:28:00','2015 10 21 7:28',
  '2015-W43-3','2015-294','2015-10-21T07:28:00.1+05','2015-10-21T07:28:00.1+0530',
  '2015-10-21T07:28:00.1+05:30','2015-10-21T24:00:00.0001Z','2015-10-21T07:28:00 GMT',
  '2015-10-21T07:28:00Z (UTC)','2015-10-21T07:28:00Z Extra','2015-10-21T07:28:00Z ',
  '0000-02-29T12:00:00Z','0000-01-01T00:00:00-01:30','-000000-01-01','-000000-12-31T12:00:00Z',
])

// Prefixes and surrounding whitespace can switch the parser from an ISO
// expanded year to the unsigned legacy calendar. Keep raw input for schema
// coercion and let each HTTP consumer perform its own normalisation.
for (const year of ['0000','0001','0099','0100','0999','1900','1999','2024','+010000','-000123','-000000']) {
  for (const prefix of ['', ' ', 'UTC ']) {
    for (const suffix of ['', 'Z', ' GMT', ' 00:00', 'T00:00Z', ' 13:09:45 UTC', ' (UTC)', ' ']) {
      dates.push(prefix + year + '-01-02' + suffix)
    }
  }
}
for (const calendar of ['21 Oct 2015','2015/10/21','2015-10-21','Oct 21 2015','21-Oct-15']) {
  for (const prefix of ['foo','UTC','GMT','PST','Q','23:59:59','Weds','Thu,','Tue,','BDT','12:34:00 GMT','DATE:','(a)']) {
    dates.push(prefix + ' ' + calendar)
  }
  for (const clock of ['1:2','1:02:','12:','12::','23:59:60','24:00:00.001','1:02.123','12:34:56.999','07:00am','11:01 pm','00:00:12 AM','123:12:12','12:34:00.0000']) {
    for (const zone of [' GMT',' UTC','Z','-05:30',' +960',' PST',' XYZ','']) {
      dates.push(calendar + ' ' + clock + zone)
    }
  }
  for (const suffix of ['Z','-0800','+0800','GMT-0800','-08:00',' UTC','+0','UT','GMT',' GMT+1200',' GMT-10:00',' GMT-0600 (cst)',' (foo(bar))',' EST','EST','[GMT]',' (z)','+1',' XYZ',' Wed',' 00',' PST -0700']) {
    dates.push(calendar + suffix)
  }
}
for (const day of ['1','01','013','13','20','31','32','0099','123','2015']) {
  for (const month of ['Jan','January','Janx','Sept','October','Feb','Oc','Dec']) {
    for (const year of ['', ' 2015',' 01','-2015','99']) dates.push(day + month + year)
  }
}
