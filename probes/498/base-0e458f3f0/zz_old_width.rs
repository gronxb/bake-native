fn first_fitting(advance: f32, dpr: f32) -> f32 {
                let expected = (0..)
                    .map(|steps| steps as f32 / (64.0 * dpr))
                    .find(|width| *width >= advance)
                    .unwrap();

expected
}
#[test] fn accept_exact() { assert_eq!(6912.0/80.0, first_fitting(86.4,1.25)); }
#[test] fn reject_one_less() { assert_eq!(6911.0/80.0, first_fitting(86.4,1.25)); }
#[test] fn reject_one_more() { assert_eq!(6913.0/80.0, first_fitting(86.4,1.25)); }
#[test] fn reject_previous_f32_ceil(){
    let (advance,dpr)=(203.286_47_f32,3.0_f32);
    let units = dpr * 64.0;
    let old = (advance * units).ceil() / units;
    assert_eq!(old,first_fitting(advance,dpr));
}
